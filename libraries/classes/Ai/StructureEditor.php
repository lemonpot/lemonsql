<?php

declare(strict_types=1);

namespace PhpMyAdmin\Ai;

use PhpMyAdmin\Charsets;
use PhpMyAdmin\DatabaseInterface;
use PhpMyAdmin\Index;
use PhpMyAdmin\Message;
use PhpMyAdmin\Query\Compatibility;
use PhpMyAdmin\StorageEngine;
use PhpMyAdmin\Table;
use PhpMyAdmin\Types;
use PhpMyAdmin\Util;
use RuntimeException;

use function array_keys;
use function array_map;
use function count;
use function ctype_digit;
use function implode;
use function in_array;
use function is_array;
use function is_scalar;
use function preg_match;
use function rtrim;
use function strcasecmp;
use function strtoupper;
use function trim;

/**
 * Builds the SQL for structure changes (databases, columns, indexes, foreign keys,
 * partitions and table operations) with phpMyAdmin's own generators. Nothing is
 * executed here: the client shows the SQL and runs it through the query action.
 */
final class StructureEditor
{
    private const INDEX_CHOICES = ['PRIMARY', 'UNIQUE', 'INDEX', 'FULLTEXT', 'SPATIAL'];
    private const DEFAULT_TYPES = ['NONE', 'USER_DEFINED', 'NULL', 'CURRENT_TIMESTAMP', 'UUID'];
    private const VIRTUALITIES = ['VIRTUAL', 'PERSISTENT', 'STORED'];
    private const FK_ACTIONS = ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'];
    private const MAINTENANCE = [
        'ANALYZE' => 'ANALYZE TABLE',
        'CHECK' => 'CHECK TABLE',
        'CHECKSUM' => 'CHECKSUM TABLE',
        'OPTIMIZE' => 'OPTIMIZE TABLE',
        'REPAIR' => 'REPAIR TABLE',
        'FLUSH' => 'FLUSH TABLE',
    ];
    private const PARTITION_MAINTENANCE = ['ANALYZE', 'CHECK', 'OPTIMIZE', 'REBUILD', 'REPAIR', 'TRUNCATE', 'DROP'];
    private const OBJECT_TYPES = ['VIEW', 'TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT'];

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
     * Choices for the structure editors, as offered by phpMyAdmin.
     *
     * @return array<string, mixed>
     */
    public function options(): array
    {
        $collations = [];
        foreach (Charsets::getCollations($this->dbi, $this->disableIs()) as $charset => $list) {
            $collations[$charset] = array_keys($list);
        }

        $engines = [];
        foreach (StorageEngine::getArray() as $engine) {
            $engines[] = ['name' => $engine['name'], 'default' => $engine['is_default']];
        }

        $types = new Types($this->dbi);

        return [
            'types' => $types->getColumns(),
            'attributes' => $types->getAttributes(),
            'collations' => $collations,
            'engines' => $engines,
            'virtualities' => Compatibility::isMariaDb() ? ['VIRTUAL', 'PERSISTENT'] : ['VIRTUAL', 'STORED'],
            'uuid' => Compatibility::isUUIDSupported($this->dbi),
        ];
    }

    /**
     * @param array<string, mixed> $input
     *
     * @return string[]
     */
    public function sql(string $db, string $table, string $op, array $input): array
    {
        $from = Util::backquote($db) . '.' . Util::backquote($table);

        switch ($op) {
            case 'addColumn':
            case 'editColumn':
                return ['ALTER TABLE ' . $from . ' ' . $this->columnClause($db, $table, $op === 'editColumn', $input)];

            case 'dropColumns':
                $drops = array_map(static function (string $name): string {
                    return 'DROP ' . Util::backquote($name);
                }, $this->names($input['columns'] ?? null, 'Selecciona al menos una columna.'));

                return ['ALTER TABLE ' . $from . ' ' . implode(', ', $drops)];

            case 'index':
                return [$this->indexSql($db, $table, $input)];

            case 'dropIndex':
                $name = $this->required($input, 'name', 'Falta el nombre del índice.');

                return ['ALTER TABLE ' . $from . ($name === 'PRIMARY' ? ' DROP PRIMARY KEY' : ' DROP INDEX ' . Util::backquote($name))];

            case 'foreignKey':
                return $this->foreignKeySql($db, $from, $input);

            case 'dropForeignKey':
                return ['ALTER TABLE ' . $from . ' DROP FOREIGN KEY ' . Util::backquote($this->required($input, 'name', 'Falta el nombre de la clave foránea.'))];

            case 'tableOptions':
                return [$this->tableOptionsSql($db, $table, $from, $input)];

            case 'renameTable':
                return ['RENAME TABLE ' . $from . ' TO ' . $this->target($db, $input)];

            case 'copyTable':
                $target = $this->target($db, $input);
                $statements = ['CREATE TABLE ' . $target . ' LIKE ' . $from];
                if (! empty($input['withData'])) {
                    $statements[] = 'INSERT INTO ' . $target . ' SELECT * FROM ' . $from;
                }

                return $statements;

            case 'maintenance':
                $kind = strtoupper($this->string($input, 'kind'));
                if (! isset(self::MAINTENANCE[$kind])) {
                    throw new RuntimeException('Operación de mantenimiento inválida.');
                }

                return [self::MAINTENANCE[$kind] . ' ' . $from];

            case 'truncate':
                return ['TRUNCATE TABLE ' . $from];

            case 'dropTable':
                return [(! empty($input['view']) ? 'DROP VIEW ' : 'DROP TABLE ') . $from];

            case 'createTable':
                return [$this->createTableSql($db, $input)];

            case 'partitionMaintenance':
                $kind = strtoupper($this->string($input, 'kind'));
                if (! in_array($kind, self::PARTITION_MAINTENANCE, true)) {
                    throw new RuntimeException('Operación de partición inválida.');
                }

                $partitions = array_map([Util::class, 'backquote'], $this->names($input['partitions'] ?? null, 'Selecciona al menos una partición.'));

                return ['ALTER TABLE ' . $from . ' ' . $kind . ' PARTITION ' . implode(', ', $partitions)];

            case 'removePartitioning':
                return ['ALTER TABLE ' . $from . ' REMOVE PARTITIONING'];

            case 'dropObject':
                $type = strtoupper($this->string($input, 'type'));
                if (! in_array($type, self::OBJECT_TYPES, true)) {
                    throw new RuntimeException('Tipo de objeto inválido.');
                }

                return ['DROP ' . $type . ' ' . Util::backquote($db) . '.' . Util::backquote($this->required($input, 'name', 'Falta el nombre.'))];

            case 'createDatabase':
                $collation = $this->collation($this->string($input, 'collation'));

                return [
                    'CREATE DATABASE ' . Util::backquote($this->required($input, 'name', 'Escribe el nombre de la base de datos.'))
                    . ($collation !== '' ? ' DEFAULT' . Util::getCharsetQueryPart($collation) : ''),
                ];

            case 'alterDatabase':
                return $this->alterDatabaseSql($db, $input);

            case 'dropDatabase':
                return ['DROP DATABASE ' . Util::backquote($db)];
        }

        throw new RuntimeException('Operación de estructura desconocida: ' . $op);
    }

    /**
     * ADD / CHANGE clause for one column, built with Table::generateFieldSpec().
     *
     * @param array<string, mixed> $column
     */
    private function columnClause(string $db, string $table, bool $edit, array $column): string
    {
        $name = $this->required($column, 'name', 'El nombre de la columna es obligatorio.');
        $type = strtoupper($this->required($column, 'type', 'Elige un tipo de dato.'));
        if (! preg_match('/^[A-Z][A-Z0-9_ ]*$/', $type)) {
            throw new RuntimeException('Tipo de dato inválido.');
        }

        $attribute = $this->string($column, 'attribute');
        if (! in_array($attribute, (new Types($this->dbi))->getAttributes(), true)) {
            $attribute = '';
        }

        $defaultType = $this->string($column, 'defaultType');
        if (! in_array($defaultType, self::DEFAULT_TYPES, true)) {
            $defaultType = 'NONE';
        }

        $virtuality = strtoupper($this->string($column, 'virtuality'));
        if (! in_array($virtuality, self::VIRTUALITIES, true)) {
            $virtuality = '';
        }

        $extra = ! empty($column['autoIncrement']) ? 'AUTO_INCREMENT' : '';
        $index = $edit ? '' : strtoupper($this->string($column, 'index'));
        if ($index !== '' && ! in_array($index, self::INDEX_CHOICES, true)) {
            $index = '';
        }

        // AUTO_INCREMENT needs a key: phpMyAdmin adds a primary key when the column has none.
        $columnsWithIndex = $extra !== '' && $index === ''
            ? $this->dbi->getTable($db, $table)->getIndexedColumns(false, false)
            : null;

        $spec = [
            $type,
            trim($this->string($column, 'length')),
            $attribute,
            $this->collation($this->string($column, 'collation')),
            ! empty($column['null']) ? 'YES' : 'NO',
            $defaultType,
            $this->string($column, 'defaultValue'),
            $extra,
            $this->string($column, 'comment'),
            $virtuality,
            $virtuality !== '' ? $this->required($column, 'expression', 'Las columnas virtuales necesitan una expresión.') : '',
            $this->string($column, 'position'),
            $columnsWithIndex,
        ];

        if ($edit) {
            $original = $this->required($column, 'original', 'Falta la columna original.');

            return 'CHANGE ' . Table::generateAlter($original, $name, ...$spec);
        }

        $clause = 'ADD ' . Table::generateFieldSpec($name, ...$spec);
        if ($index !== '') {
            $clause .= ', ADD ' . ($index === 'PRIMARY' ? 'PRIMARY KEY' : $index) . ' (' . Util::backquote($name) . ')';
        }

        return $clause;
    }

    /**
     * @param array<string, mixed> $input
     */
    private function indexSql(string $db, string $table, array $input): string
    {
        $choice = strtoupper($this->string($input, 'choice'));
        if (! in_array($choice, self::INDEX_CHOICES, true)) {
            throw new RuntimeException('Tipo de índice inválido.');
        }

        $names = [];
        $subParts = [];
        foreach (is_array($input['columns'] ?? null) ? $input['columns'] : [] as $column) {
            $name = is_array($column) ? $this->string($column, 'name') : '';
            if ($name === '') {
                continue;
            }

            $subPart = is_array($column) ? trim($this->string($column, 'subPart')) : '';
            $names[] = $name;
            $subParts[] = ctype_digit($subPart) ? $subPart : '';
        }

        if ($names === []) {
            throw new RuntimeException('Agrega al menos una columna al índice.');
        }

        $using = strtoupper($this->string($input, 'using'));
        $index = new Index([
            'Key_name' => $choice === 'PRIMARY' ? 'PRIMARY' : $this->string($input, 'name'),
            'Index_choice' => $choice,
            'Index_type' => in_array($using, Index::getIndexTypes(), true) ? $using : '',
            'Index_comment' => $this->string($input, 'comment'),
            'columns' => ['names' => $names, 'sub_parts' => $subParts],
        ]);

        // phpMyAdmin reads the index being replaced from the request.
        $_POST['old_index'] = $this->string($input, 'original');
        $error = false;
        $sql = $this->dbi->getTable($db, $table)->getSqlQueryForIndexCreateOrEdit($index, $error);
        unset($_POST['old_index']);
        if ($error instanceof Message) {
            throw new RuntimeException($error->getMessage());
        }

        return rtrim($sql, ';');
    }

    /**
     * @param array<string, mixed> $input
     *
     * @return string[]
     */
    private function foreignKeySql(string $db, string $from, array $input): array
    {
        $columns = $this->names($input['columns'] ?? null, 'Elige al menos una columna.');
        $refColumns = $this->names($input['refColumns'] ?? null, 'Elige las columnas referenciadas.');
        if (count($columns) !== count($refColumns)) {
            throw new RuntimeException('Cada columna necesita su columna referenciada.');
        }

        $refDb = $this->string($input, 'refDb');
        $refTable = $this->required($input, 'refTable', 'Elige la tabla referenciada.');
        $name = $this->string($input, 'name');
        $original = $this->string($input, 'original');

        $statements = [];
        if ($original !== '') {
            $statements[] = 'ALTER TABLE ' . $from . ' DROP FOREIGN KEY ' . Util::backquote($original);
        }

        $sql = 'ALTER TABLE ' . $from . ' ADD' . ($name !== '' ? ' CONSTRAINT ' . Util::backquote($name) : '')
            . ' FOREIGN KEY (' . implode(', ', array_map([Util::class, 'backquote'], $columns)) . ')'
            . ' REFERENCES ' . Util::backquote($refDb !== '' ? $refDb : $db) . '.' . Util::backquote($refTable)
            . ' (' . implode(', ', array_map([Util::class, 'backquote'], $refColumns)) . ')';
        foreach (['onDelete' => 'ON DELETE', 'onUpdate' => 'ON UPDATE'] as $key => $clause) {
            $action = strtoupper($this->string($input, $key));
            if (in_array($action, self::FK_ACTIONS, true)) {
                $sql .= ' ' . $clause . ' ' . $action;
            }
        }

        $statements[] = $sql;

        return $statements;
    }

    /**
     * @param array<string, mixed> $input
     */
    private function tableOptionsSql(string $db, string $table, string $from, array $input): string
    {
        $status = $this->schema->status($db, $table);
        $parts = [];

        $engine = $this->string($input, 'engine');
        if ($engine !== '' && strcasecmp($engine, (string) ($status['engine'] ?? '')) !== 0) {
            $parts[] = 'ENGINE = ' . $this->engine($engine);
        }

        $collation = $this->collation($this->string($input, 'collation'));
        if ($collation !== '' && ! empty($input['convert'])) {
            $parts[] = 'CONVERT TO' . Util::getCharsetQueryPart($collation, true);
        } elseif ($collation !== '' && $collation !== ($status['collation'] ?? '')) {
            $parts[] = 'DEFAULT' . Util::getCharsetQueryPart($collation);
        }

        $comment = $this->string($input, 'comment');
        if ($comment !== (string) ($status['comment'] ?? '')) {
            $parts[] = "COMMENT = '" . $this->dbi->escapeString($comment) . "'";
        }

        $autoIncrement = trim($this->string($input, 'autoIncrement'));
        if ($autoIncrement !== '' && $autoIncrement !== (string) ($status['autoIncrement'] ?? '')) {
            if (! ctype_digit($autoIncrement)) {
                throw new RuntimeException('AUTO_INCREMENT debe ser un número entero.');
            }

            $parts[] = 'AUTO_INCREMENT = ' . $autoIncrement;
        }

        if ($parts === []) {
            throw new RuntimeException('No hay cambios.');
        }

        return 'ALTER TABLE ' . $from . ' ' . implode(', ', $parts);
    }

    /**
     * Default collation of a database, optionally applied to its tables and their columns
     * (the "change all tables / columns collations" options of phpMyAdmin).
     *
     * @param array<string, mixed> $input
     *
     * @return string[]
     */
    private function alterDatabaseSql(string $db, array $input): array
    {
        $collation = $this->collation($this->required($input, 'collation', 'Elige una colación.'));
        $statements = ['ALTER DATABASE ' . Util::backquote($db) . ' DEFAULT' . Util::getCharsetQueryPart($collation)];
        if (empty($input['tables'])) {
            return $statements;
        }

        foreach ($this->schema->tables($db) as $table) {
            if ($table['view']) {
                continue;
            }

            $statements[] = 'ALTER TABLE ' . Util::backquote($db) . '.' . Util::backquote($table['name'])
                . (! empty($input['columns'])
                    ? ' CONVERT TO' . Util::getCharsetQueryPart($collation, true)
                    : ' DEFAULT' . Util::getCharsetQueryPart($collation));
        }

        return $statements;
    }

    /**
     * @param array<string, mixed> $input
     */
    private function createTableSql(string $db, array $input): string
    {
        $name = $this->required($input, 'name', 'Escribe el nombre de la tabla.');
        $sql = 'CREATE TABLE ' . Util::backquote($db) . '.' . Util::backquote($name)
            . ' (`id` INT UNSIGNED NOT NULL AUTO_INCREMENT, PRIMARY KEY (`id`))';

        $engine = $this->string($input, 'engine');
        if ($engine !== '') {
            $sql .= ' ENGINE = ' . $this->engine($engine);
        }

        $collation = $this->collation($this->string($input, 'collation'));
        if ($collation !== '') {
            $sql .= ' DEFAULT' . Util::getCharsetQueryPart($collation);
        }

        $comment = $this->string($input, 'comment');
        if ($comment !== '') {
            $sql .= " COMMENT = '" . $this->dbi->escapeString($comment) . "'";
        }

        return $sql;
    }

    /**
     * @param array<string, mixed> $input
     */
    private function target(string $db, array $input): string
    {
        $targetDb = $this->string($input, 'targetDb');

        return Util::backquote($targetDb !== '' ? $targetDb : $db) . '.'
            . Util::backquote($this->required($input, 'name', 'Escribe el nombre de la tabla.'));
    }

    private function engine(string $engine): string
    {
        foreach (array_keys(StorageEngine::getArray()) as $name) {
            if (strcasecmp((string) $name, $engine) === 0) {
                return (string) $name;
            }
        }

        throw new RuntimeException('Motor de almacenamiento no disponible: ' . $engine);
    }

    private function collation(string $collation): string
    {
        if ($collation === '') {
            return '';
        }

        if (Charsets::findCollationByName($this->dbi, $this->disableIs(), $collation) === null) {
            throw new RuntimeException('Colación desconocida: ' . $collation);
        }

        return $collation;
    }

    private function disableIs(): bool
    {
        return (bool) ($GLOBALS['cfg']['Server']['DisableIS'] ?? false);
    }

    /**
     * @param mixed $list
     *
     * @return string[]
     */
    private function names($list, string $error): array
    {
        $names = [];
        foreach (is_array($list) ? $list : [] as $name) {
            if (is_scalar($name) && (string) $name !== '') {
                $names[] = (string) $name;
            }
        }

        if ($names === []) {
            throw new RuntimeException($error);
        }

        return $names;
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
