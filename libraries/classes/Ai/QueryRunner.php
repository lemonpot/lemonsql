<?php

declare(strict_types=1);

namespace PhpMyAdmin\Ai;

use PhpMyAdmin\DatabaseInterface;
use PhpMyAdmin\FieldMetadata;
use PhpMyAdmin\SqlParser\Parser;
use PhpMyAdmin\SqlParser\Statement;
use PhpMyAdmin\SqlParser\Statements\DeleteStatement;
use PhpMyAdmin\SqlParser\Statements\DropStatement;
use PhpMyAdmin\SqlParser\Statements\SelectStatement;
use PhpMyAdmin\SqlParser\Statements\TruncateStatement;
use PhpMyAdmin\SqlParser\Statements\UpdateStatement;
use PhpMyAdmin\SqlParser\Statements\WithStatement;
use PhpMyAdmin\SqlParser\Token;
use PhpMyAdmin\SqlParser\TokensList;
use PhpMyAdmin\SqlParser\Utils\Query;
use PhpMyAdmin\Util;
use RuntimeException;

use function array_keys;
use function bin2hex;
use function count;
use function html_entity_decode;
use function implode;
use function in_array;
use function is_array;
use function microtime;
use function ord;
use function round;
use function strlen;
use function strtoupper;
use function trim;

use const ENT_HTML5;
use const ENT_QUOTES;

/**
 * Executes SQL for the AI interface and returns plain arrays ready for JSON.
 */
final class QueryRunner
{
    public const MAX_ROWS = 1000;

    private const READ_ONLY_TYPES = ['SELECT', 'SHOW', 'EXPLAIN'];

    private const WRITE_KEYWORDS = [
        'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'RENAME',
        'GRANT', 'REVOKE', 'LOAD', 'CALL', 'HANDLER', 'LOCK', 'INTO',
    ];

    /** @var DatabaseInterface */
    private $dbi;

    public function __construct(DatabaseInterface $dbi)
    {
        $this->dbi = $dbi;
    }

    public function useDatabase(string $db): void
    {
        if ($db !== '' && ! $this->dbi->selectDb($db)) {
            throw new RuntimeException($this->error() ?: 'No se pudo seleccionar la base de datos ' . $db);
        }
    }

    /**
     * Last MySQL error as plain text (phpMyAdmin returns it HTML escaped).
     */
    private function error(): string
    {
        return html_entity_decode($this->dbi->getError(), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }

    /**
     * Splits SQL into statements, keeping the original text of each one.
     *
     * @return array<int, array{sql: string, statement: Statement|null, list: TokensList|null}>
     */
    public function split(string $sql): array
    {
        $parser = new Parser($sql);
        $statements = [];
        foreach ($parser->statements as $statement) {
            $text = '';
            for ($i = $statement->first; $i <= $statement->last; $i++) {
                if ($parser->list->tokens[$i]->type === Token::TYPE_DELIMITER) {
                    continue;
                }

                $text .= $parser->list->tokens[$i]->token;
            }

            $text = trim($text);
            if ($text === '') {
                continue;
            }

            $statements[] = ['sql' => $text, 'statement' => $statement, 'list' => $parser->list];
        }

        if ($statements === [] && trim($sql) !== '') {
            $statements[] = ['sql' => trim($sql), 'statement' => null, 'list' => null];
        }

        return $statements;
    }

    /**
     * Whether every statement only reads data (used to auto-run agent queries).
     */
    public function isReadOnly(string $sql): bool
    {
        $statements = $this->split($sql);
        if ($statements === []) {
            return false;
        }

        foreach ($statements as $item) {
            $statement = $item['statement'];
            if ($statement === null || $item['list'] === null) {
                return false;
            }

            $type = $statement instanceof WithStatement ? 'SELECT' : Query::getFlags($statement)['querytype'];
            if (! in_array($type, self::READ_ONLY_TYPES, true)) {
                return false;
            }

            for ($i = $statement->first; $i <= $statement->last; $i++) {
                $token = $item['list']->tokens[$i];
                if (
                    $token->type === Token::TYPE_KEYWORD
                    && in_array(strtoupper((string) $token->keyword), self::WRITE_KEYWORDS, true)
                ) {
                    return false;
                }
            }
        }

        return true;
    }

    /**
     * Returns a human readable warning if the SQL contains destructive statements.
     */
    public function destructiveReason(string $sql): ?string
    {
        foreach ($this->split($sql) as $item) {
            $statement = $item['statement'];
            if ($statement instanceof DropStatement) {
                return 'La consulta contiene DROP: eliminará objetos de forma permanente.';
            }

            if ($statement instanceof TruncateStatement) {
                return 'La consulta contiene TRUNCATE: vaciará la tabla por completo.';
            }

            if (
                ($statement instanceof DeleteStatement || $statement instanceof UpdateStatement)
                && empty($statement->where)
            ) {
                return 'La consulta contiene UPDATE/DELETE sin WHERE: afectará todas las filas.';
            }
        }

        return null;
    }

    /**
     * Runs all statements, stopping at the first error.
     *
     * @return array<int, array<string, mixed>>
     */
    public function run(string $sql, int $maxRows = self::MAX_ROWS): array
    {
        $results = [];
        foreach ($this->split($sql) as $item) {
            $result = $this->execute($item['sql'], $maxRows, $item['statement'] instanceof SelectStatement);
            $results[] = $result;
            if (isset($result['error'])) {
                break;
            }
        }

        return $results;
    }

    /**
     * Runs already separated statements as they are (bodies like BEGIN ... END stay whole).
     *
     * @param string[] $statements
     *
     * @return array<int, array<string, mixed>>
     */
    public function runStatements(array $statements, int $maxRows = self::MAX_ROWS): array
    {
        $results = [];
        foreach ($statements as $sql) {
            $result = $this->execute($sql, $maxRows);
            $results[] = $result;
            if (isset($result['error'])) {
                break;
            }
        }

        return $results;
    }

    /**
     * Executes a single statement. SELECTs without LIMIT get one, like phpMyAdmin does when browsing.
     *
     * @return array<string, mixed>
     */
    public function execute(string $sql, int $maxRows, bool $addLimit = false): array
    {
        $toRun = $sql;
        if ($addLimit) {
            $parser = new Parser($sql);
            $statement = $parser->statements[0] ?? null;
            $flags = Query::getFlags($statement, true);
            if (
                $statement instanceof SelectStatement
                && $flags['select_from'] && ! $flags['limit'] && ! $flags['is_export'] && ! $flags['is_analyse']
            ) {
                $toRun = Query::replaceClause($statement, $parser->list, 'LIMIT 0, ' . ($maxRows + 1));
            }
        }

        $start = microtime(true);
        $result = $this->dbi->tryQuery($toRun);
        $time = round((microtime(true) - $start) * 1000, 1);

        if ($result === false) {
            return ['sql' => $sql, 'error' => $this->error(), 'time' => $time];
        }

        $fields = $this->dbi->getFieldsMeta($result);
        if ($fields === []) {
            return ['sql' => $sql, 'affected' => (int) $this->dbi->affectedRows(), 'time' => $time];
        }

        $rows = [];
        $truncated = false;
        while (($row = $result->fetchRow()) !== []) {
            if (count($rows) >= $maxRows) {
                $truncated = true;
                break;
            }

            $rows[] = $this->formatRow($row, $fields);
        }

        return [
            'sql' => $sql,
            'columns' => $this->formatColumns($fields),
            'rows' => $rows,
            'truncated' => $truncated,
            'time' => $time,
        ];
    }

    /**
     * Browses a table page by page.
     *
     * @return array<string, mixed>
     */
    public function browse(
        string $db,
        string $table,
        int $offset,
        int $limit,
        string $where,
        string $orderBy,
        string $orderDir
    ): array {
        $from = Util::backquote($db) . '.' . Util::backquote($table);
        $whereSql = trim($where) !== '' ? ' WHERE ' . $where : '';
        $sql = 'SELECT * FROM ' . $from . $whereSql;
        if ($orderBy !== '') {
            $sql .= ' ORDER BY ' . Util::backquote($orderBy) . ($orderDir === 'DESC' ? ' DESC' : ' ASC');
        }

        $sql .= ' LIMIT ' . $offset . ', ' . $limit;

        $result = $this->execute($sql, $limit);
        if (isset($result['error'])) {
            return $result;
        }

        if ($whereSql === '') {
            $result['total'] = (int) $this->dbi->getTable($db, $table)->countRecords();
        } else {
            $result['total'] = (int) $this->dbi->fetchValue('SELECT COUNT(*) FROM ' . $from . $whereSql);
        }

        $result['primaryKey'] = [];
        foreach ($this->dbi->getColumns($db, $table) as $column) {
            if ($column['Key'] !== 'PRI') {
                continue;
            }

            $result['primaryKey'][] = $column['Field'];
        }

        return $result;
    }

    /**
     * Builds (and optionally runs in a transaction) the statements for grid edits.
     *
     * @param array<int, mixed> $changes list of {type: update|delete|insert, where?: {}, values?: {}}
     *
     * @return array<string, mixed>
     */
    public function save(string $db, string $table, array $changes, bool $execute): array
    {
        $from = Util::backquote($db) . '.' . Util::backquote($table);
        $statements = [];
        foreach ($changes as $change) {
            if (! is_array($change)) {
                continue;
            }

            $where = is_array($change['where'] ?? null) ? $change['where'] : [];
            $values = is_array($change['values'] ?? null) ? $change['values'] : [];
            $type = $change['type'] ?? '';

            if ($type === 'update' && $values !== [] && $where !== []) {
                $set = [];
                foreach ($values as $column => $value) {
                    $set[] = Util::backquote((string) $column) . ' = ' . $this->quote($value);
                }

                $statements[] = 'UPDATE ' . $from . ' SET ' . implode(', ', $set)
                    . ' WHERE ' . $this->condition($where) . ' LIMIT 1';
            } elseif ($type === 'delete' && $where !== []) {
                $statements[] = 'DELETE FROM ' . $from . ' WHERE ' . $this->condition($where) . ' LIMIT 1';
            } elseif ($type === 'insert') {
                $columns = [];
                $quoted = [];
                foreach ($values as $column => $value) {
                    $columns[] = Util::backquote((string) $column);
                    $quoted[] = $this->quote($value);
                }

                $statements[] = $columns === []
                    ? 'INSERT INTO ' . $from . ' () VALUES ()'
                    : 'INSERT INTO ' . $from . ' (' . implode(', ', $columns) . ') VALUES (' . implode(', ', $quoted) . ')';
            }
        }

        if (! $execute || $statements === []) {
            return ['statements' => $statements];
        }

        $this->dbi->tryQuery('START TRANSACTION');
        $affected = 0;
        foreach ($statements as $sql) {
            if ($this->dbi->tryQuery($sql) === false) {
                $error = $this->error();
                $this->dbi->tryQuery('ROLLBACK');

                return ['statements' => $statements, 'error' => $error, 'failed' => $sql];
            }

            $affected += (int) $this->dbi->affectedRows();
        }

        $this->dbi->tryQuery('COMMIT');

        return ['statements' => $statements, 'affected' => $affected];
    }

    /**
     * @param array<string, mixed> $where
     */
    private function condition(array $where): string
    {
        $parts = [];
        foreach ($where as $column => $value) {
            $parts[] = Util::backquote((string) $column) . ($value === null ? ' IS NULL' : ' = ' . $this->quote($value));
        }

        return implode(' AND ', $parts);
    }

    /**
     * @param mixed $value
     */
    private function quote($value): string
    {
        if ($value === null) {
            return 'NULL';
        }

        return "'" . $this->dbi->escapeString((string) $value) . "'";
    }

    /**
     * @param FieldMetadata[] $fields
     *
     * @return array<int, array<string, mixed>>
     */
    private function formatColumns(array $fields): array
    {
        $columns = [];
        foreach ($fields as $field) {
            $columns[] = [
                'name' => $field->name,
                'table' => $field->orgtable,
                'type' => $field->getMappedType(),
                'numeric' => $field->isNumeric(),
                'binary' => $field->isBinary() && ! $field->isMappedTypeBit,
                'pk' => $field->isPrimaryKey(),
            ];
        }

        return $columns;
    }

    /**
     * @param array<int, string|null> $row
     * @param FieldMetadata[]         $fields
     *
     * @return array<int, string|null>
     */
    private function formatRow(array $row, array $fields): array
    {
        foreach (array_keys($row) as $i) {
            $value = $row[$i];
            if ($value === null || ! isset($fields[$i])) {
                continue;
            }

            if ($fields[$i]->isMappedTypeBit) {
                $number = 0;
                for ($j = 0, $length = strlen($value); $j < $length; $j++) {
                    $number = ($number << 8) | ord($value[$j]);
                }

                $row[$i] = (string) $number;
            } elseif ($fields[$i]->isBinary()) {
                $row[$i] = strlen($value) <= 32 ? '0x' . bin2hex($value) : '[BINARY ' . strlen($value) . ' bytes]';
            }
        }

        return $row;
    }
}
