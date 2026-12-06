<?php

declare(strict_types=1);

namespace PhpMyAdmin\Ai;

use PhpMyAdmin\DatabaseInterface;
use PhpMyAdmin\Util;
use RuntimeException;

use function array_diff;
use function array_keys;
use function array_map;
use function array_merge;
use function array_unique;
use function array_values;
use function count;
use function ctype_digit;
use function implode;
use function in_array;
use function is_array;
use function is_scalar;
use function preg_match;
use function stripos;
use function strtoupper;
use function substr;
use function trim;

/**
 * Server administration for the AI interface: databases, processes, status,
 * variables, users and privileges. Reads run here; changes are returned as SQL
 * for the client to review and run with the user's own privileges.
 */
final class ServerAdmin
{
    /** Privileges as grouped by phpMyAdmin, with the scopes where each one applies. */
    private const PRIVILEGES = [
        'Datos' => [
            'SELECT' => 'gdt', 'INSERT' => 'gdt', 'UPDATE' => 'gdt', 'DELETE' => 'gdt', 'FILE' => 'g',
        ],
        'Estructura' => [
            'CREATE' => 'gdt', 'ALTER' => 'gdt', 'INDEX' => 'gdt', 'DROP' => 'gdt',
            'CREATE TEMPORARY TABLES' => 'gd', 'SHOW VIEW' => 'gdt', 'CREATE ROUTINE' => 'gd',
            'ALTER ROUTINE' => 'gd', 'EXECUTE' => 'gd', 'CREATE VIEW' => 'gdt', 'EVENT' => 'gd', 'TRIGGER' => 'gdt',
        ],
        'Administración' => [
            'SUPER' => 'g', 'PROCESS' => 'g', 'RELOAD' => 'g', 'SHUTDOWN' => 'g', 'SHOW DATABASES' => 'g',
            'LOCK TABLES' => 'gd', 'REFERENCES' => 'gdt', 'REPLICATION CLIENT' => 'g',
            'REPLICATION SLAVE' => 'g', 'CREATE USER' => 'g',
        ],
    ];

    /** @var DatabaseInterface */
    private $dbi;

    /** @var Schema */
    private $schema;

    public function __construct(DatabaseInterface $dbi, Schema $schema)
    {
        $this->dbi = $dbi;
        $this->schema = $schema;
    }

    /**
     * Databases visible to the user with collation, number of tables and size.
     *
     * @return array<int, array<string, mixed>>
     */
    public function databases(): array
    {
        $rows = $this->dbi->fetchResult(
            'SELECT s.SCHEMA_NAME AS name, s.DEFAULT_COLLATION_NAME AS collation,'
            . ' COUNT(t.TABLE_NAME) AS tables, SUM(t.TABLE_ROWS) AS `rows`,'
            . ' SUM(t.DATA_LENGTH + t.INDEX_LENGTH) AS size'
            . ' FROM information_schema.SCHEMATA s'
            . ' LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME'
            . ' GROUP BY s.SCHEMA_NAME, s.DEFAULT_COLLATION_NAME ORDER BY s.SCHEMA_NAME',
            'name'
        );

        $databases = [];
        foreach ($this->schema->databases() as $name) {
            $row = $rows[$name] ?? ['name' => $name, 'collation' => null, 'tables' => 0, 'rows' => null, 'size' => null];
            $databases[] = [
                'name' => $name,
                'collation' => $row['collation'],
                'tables' => (int) $row['tables'],
                'rows' => $row['rows'] === null ? null : (int) $row['rows'],
                'size' => $row['size'] === null ? null : (int) $row['size'],
            ];
        }

        return $databases;
    }

    /**
     * @return array<string, mixed>
     */
    public function processes(): array
    {
        $rows = $this->dbi->tryQuery('SHOW FULL PROCESSLIST');
        if ($rows === false) {
            throw new RuntimeException('No se pudo leer la lista de procesos.');
        }

        return [
            'processes' => $rows->fetchAllAssoc(),
            'self' => (int) $this->dbi->fetchValue('SELECT CONNECTION_ID()'),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function status(): array
    {
        return [
            'version' => $this->dbi->getVersionString(),
            'comment' => $this->dbi->getVersionComment(),
            'host' => (string) $this->dbi->fetchValue('SELECT @@hostname'),
            'user' => $this->dbi->getCurrentUser(),
            'status' => $this->dbi->fetchResult('SHOW GLOBAL STATUS', 0, 1),
        ];
    }

    /**
     * @return array<string, string>
     */
    public function variables(): array
    {
        return $this->dbi->fetchResult('SHOW GLOBAL VARIABLES', 0, 1);
    }

    /**
     * Accounts with the global privileges each one has (needs SELECT on mysql.user).
     *
     * @return array<string, mixed>
     */
    public function users(): array
    {
        $columns = array_keys($this->dbi->fetchResult('SHOW COLUMNS FROM `mysql`.`user`', 'Field'));
        if ($columns === []) {
            throw new RuntimeException('Tu usuario MySQL no puede ver las cuentas (requiere SELECT sobre mysql.user).');
        }

        $privColumns = [];
        foreach ($columns as $column) {
            if (substr($column, -5) === '_priv') {
                $privColumns[] = $column;
            }
        }

        $select = array_merge(['User', 'Host'], in_array('plugin', $columns, true) ? ['plugin'] : [], $privColumns);
        $rows = $this->dbi->fetchResult(
            'SELECT ' . implode(', ', array_map([Util::class, 'backquote'], $select))
            . ' FROM `mysql`.`user` ORDER BY User, Host'
        );

        $users = [];
        foreach ($rows as $row) {
            $granted = [];
            foreach ($privColumns as $column) {
                if ($row[$column] === 'Y') {
                    $granted[] = $column;
                }
            }

            $users[] = [
                'user' => $row['User'],
                'host' => $row['Host'],
                'plugin' => $row['plugin'] ?? '',
                'privileges' => count($granted) === count($privColumns) ? 'ALL PRIVILEGES' : (count($granted) ? count($granted) . ' globales' : 'USAGE'),
                'grantOption' => in_array('Grant_priv', $granted, true),
            ];
        }

        return [
            'users' => $users,
            'current' => $this->dbi->getCurrentUser(),
            'privileges' => $this->privilegeGroups(),
        ];
    }

    /**
     * @return string[]
     */
    public function grants(string $user, string $host): array
    {
        $grants = [];
        foreach ($this->dbi->fetchResult('SHOW GRANTS FOR ' . $this->account($user, $host), null, 0) as $grant) {
            $grants[] = (string) preg_replace("/ IDENTIFIED BY PASSWORD '[^']*'/", '', $grant);
        }

        return $grants;
    }

    /**
     * @param array<string, mixed> $input
     *
     * @return string[]
     */
    public function sql(string $op, array $input): array
    {
        switch ($op) {
            case 'kill':
                $id = $this->string($input, 'id');
                if (! ctype_digit($id)) {
                    throw new RuntimeException('Id de proceso inválido.');
                }

                return ['KILL ' . $id];

            case 'setVariable':
                $name = $this->string($input, 'name');
                if (! preg_match('/^[a-z_][a-z0-9_]*$/i', $name)) {
                    throw new RuntimeException('Nombre de variable inválido.');
                }

                return ['SET GLOBAL ' . $name . ' = ' . $this->variableValue($this->string($input, 'value'))];

            case 'createUser':
                return $this->createUserSql($input);

            case 'dropUser':
                return ['DROP USER ' . $this->accountFrom($input)];

            case 'setPassword':
                return [$this->passwordSql($this->accountFrom($input), $this->string($input, 'password'))];

            case 'grant':
                $scope = $this->scope($input);
                $privileges = $this->privileges($input['privileges'] ?? null, $scope['level']);

                return [
                    'GRANT ' . implode(', ', $privileges) . ' ON ' . $scope['sql'] . ' TO ' . $this->accountFrom($input)
                    . (! empty($input['grantOption']) ? ' WITH GRANT OPTION' : ''),
                ];

            case 'revokeGrant':
                return $this->revokeGrantSql($this->accountFrom($input), $this->string($input, 'grant'));
        }

        throw new RuntimeException('Operación desconocida: ' . $op);
    }

    /**
     * @return array<string, array<int, array<string, string>>>
     */
    private function privilegeGroups(): array
    {
        $groups = [];
        foreach (self::PRIVILEGES as $group => $privileges) {
            foreach ($privileges as $privilege => $scopes) {
                $groups[$group][] = ['name' => $privilege, 'scopes' => $scopes];
            }
        }

        return $groups;
    }

    /**
     * @param array<string, mixed> $input
     *
     * @return string[]
     */
    private function createUserSql(array $input): array
    {
        $user = $this->required($input, 'user', 'Escribe el nombre de usuario.');
        $account = $this->account($user, $this->string($input, 'host') ?: '%');
        $password = $this->string($input, 'password');

        $statements = ['CREATE USER ' . $account . ($password !== '' ? " IDENTIFIED BY '" . $this->dbi->escapeString($password) . "'" : '')];

        $list = is_array($input['privileges'] ?? null) ? $input['privileges'] : [];
        if ($list !== []) {
            $statements[] = 'GRANT ' . implode(', ', $this->privileges($list, 'g')) . ' ON *.* TO ' . $account
                . (! empty($input['grantOption']) ? ' WITH GRANT OPTION' : '');
        }

        if (! empty($input['createDatabase'])) {
            $statements[] = 'CREATE DATABASE IF NOT EXISTS ' . Util::backquote($user);
            $statements[] = 'GRANT ALL PRIVILEGES ON ' . Util::backquote(Util::escapeMysqlWildcards($user)) . '.* TO ' . $account;
        }

        return $statements;
    }

    private function passwordSql(string $account, string $password): string
    {
        $version = $this->dbi->getVersion();
        $alterUser = $this->dbi->isMariaDB() ? $version >= 100200 : $version >= 50706;
        $escaped = $this->dbi->escapeString($password);

        return $alterUser
            ? 'ALTER USER ' . $account . " IDENTIFIED BY '" . $escaped . "'"
            : 'SET PASSWORD FOR ' . $account . " = PASSWORD('" . $escaped . "')";
    }

    /**
     * Turns a line of SHOW GRANTS into the matching REVOKE.
     *
     * @return string[]
     */
    private function revokeGrantSql(string $account, string $grant): array
    {
        if (! preg_match('/^GRANT (.+?) ON (.+?) TO /i', $grant, $match)) {
            throw new RuntimeException('Este permiso no se puede revocar desde aquí.');
        }

        $statements = [];
        if (strtoupper(trim($match[1])) !== 'USAGE') {
            $statements[] = 'REVOKE ' . $match[1] . ' ON ' . $match[2] . ' FROM ' . $account;
        }

        if (stripos($grant, 'WITH GRANT OPTION') !== false) {
            $statements[] = 'REVOKE GRANT OPTION ON ' . $match[2] . ' FROM ' . $account;
        }

        if ($statements === []) {
            throw new RuntimeException('USAGE solo permite conectarse; para quitar el acceso elimina el usuario.');
        }

        return $statements;
    }

    /**
     * @param array<string, mixed> $input
     *
     * @return array{level: string, sql: string}
     */
    private function scope(array $input): array
    {
        $db = $this->string($input, 'db');
        $table = $this->string($input, 'table');
        if ($db === '') {
            return ['level' => 'g', 'sql' => '*.*'];
        }

        if ($table === '') {
            return ['level' => 'd', 'sql' => Util::backquote(Util::escapeMysqlWildcards($db)) . '.*'];
        }

        return ['level' => 't', 'sql' => Util::backquote($db) . '.' . Util::backquote($table)];
    }

    /**
     * @param mixed $list
     *
     * @return string[]
     */
    private function privileges($list, string $level): array
    {
        $names = [];
        foreach (is_array($list) ? $list : [] as $name) {
            if (is_scalar($name)) {
                $names[] = strtoupper((string) $name);
            }
        }

        if (in_array('ALL PRIVILEGES', $names, true)) {
            return ['ALL PRIVILEGES'];
        }

        $allowed = [];
        foreach (self::PRIVILEGES as $privileges) {
            foreach ($privileges as $privilege => $scopes) {
                if (stripos($scopes, $level) !== false) {
                    $allowed[] = $privilege;
                }
            }
        }

        $invalid = array_diff($names, $allowed);
        if ($invalid !== []) {
            throw new RuntimeException('Privilegio no válido en este nivel: ' . implode(', ', $invalid));
        }

        if ($names === []) {
            throw new RuntimeException('Elige al menos un privilegio.');
        }

        return array_values(array_unique($names));
    }

    private function variableValue(string $value): string
    {
        $value = trim($value);
        if (preg_match('/^-?\d+(\.\d+)?$/', $value) || preg_match('/^(ON|OFF|TRUE|FALSE|DEFAULT)$/i', $value)) {
            return $value;
        }

        return "'" . $this->dbi->escapeString($value) . "'";
    }

    /**
     * @param array<string, mixed> $input
     */
    private function accountFrom(array $input): string
    {
        return $this->account($this->required($input, 'user', 'Falta el usuario.'), $this->string($input, 'host') ?: '%');
    }

    private function account(string $user, string $host): string
    {
        return "'" . $this->dbi->escapeString($user) . "'@'" . $this->dbi->escapeString($host) . "'";
    }

    /**
     * @param array<string, mixed> $input
     */
    private function required(array $input, string $key, string $error): string
    {
        $value = trim($this->string($input, $key));
        if ($value === '') {
            throw new RuntimeException($error);
        }

        return $value;
    }

    /**
     * @param array<string, mixed> $input
     */
    private function string(array $input, string $key): string
    {
        return is_scalar($input[$key] ?? null) ? (string) $input[$key] : '';
    }
}
