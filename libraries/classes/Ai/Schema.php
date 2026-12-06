<?php

declare(strict_types=1);

namespace PhpMyAdmin\Ai;

use PhpMyAdmin\DatabaseInterface;
use PhpMyAdmin\Index;
use PhpMyAdmin\Table\ColumnsDefinition;
use PhpMyAdmin\Util;
use RuntimeException;

use function array_keys;
use function array_slice;
use function array_values;
use function count;
use function implode;
use function is_array;
use function preg_match;
use function preg_replace;
use function rtrim;
use function stripos;
use function strlen;
use function strtoupper;
use function trim;

/**
 * Schema metadata for the AI interface (sidebar, autocomplete and the assistant context).
 */
final class Schema
{
    private const SUMMARY_MAX_CHARS = 40000;

    /** @var DatabaseInterface */
    private $dbi;

    public function __construct(DatabaseInterface $dbi)
    {
        $this->dbi = $dbi;
    }

    /**
     * @return string[]
     */
    public function databases(): array
    {
        $databases = [];
        foreach ($GLOBALS['dblist']->databases as $database) {
            $databases[] = (string) $database;
        }

        return $databases;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function tables(string $db): array
    {
        $rows = $this->dbi->fetchResult(
            'SELECT TABLE_NAME AS name, TABLE_TYPE AS type, TABLE_ROWS AS `rows`,'
            . ' DATA_LENGTH + INDEX_LENGTH AS size, TABLE_COMMENT AS comment,'
            . ' ENGINE AS engine, ROW_FORMAT AS rowFormat, TABLE_COLLATION AS collation,'
            . ' DATA_LENGTH AS dataLength, INDEX_LENGTH AS indexLength, DATA_FREE AS dataFree,'
            . ' AUTO_INCREMENT AS autoIncrement, CREATE_TIME AS created, UPDATE_TIME AS updated'
            . ' FROM information_schema.TABLES WHERE TABLE_SCHEMA = ' . $this->quote($db)
            . ' ORDER BY TABLE_NAME'
        );

        $int = static function ($value): ?int {
            return $value === null ? null : (int) $value;
        };
        $tables = [];
        foreach ($rows as $row) {
            $tables[] = [
                'name' => $row['name'],
                'view' => $row['type'] === 'VIEW',
                'rows' => $int($row['rows']),
                'size' => $int($row['size']),
                'comment' => (string) $row['comment'],
                'engine' => $row['engine'],
                'rowFormat' => $row['rowFormat'],
                'collation' => $row['collation'],
                'dataLength' => $int($row['dataLength']),
                'indexLength' => $int($row['indexLength']),
                'dataFree' => $int($row['dataFree']),
                'autoIncrement' => $int($row['autoIncrement']),
                'created' => $row['created'],
                'updated' => $row['updated'],
            ];
        }

        return $tables;
    }

    /**
     * Columns of every table in a database, grouped by table.
     *
     * @return array<string, array<int, array<string, string>>>
     */
    public function columns(string $db): array
    {
        $rows = $this->dbi->fetchResult(
            'SELECT TABLE_NAME AS t, COLUMN_NAME AS name, COLUMN_TYPE AS type, COLUMN_KEY AS `key`'
            . ' FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ' . $this->quote($db)
            . ' ORDER BY TABLE_NAME, ORDINAL_POSITION'
        );

        $columns = [];
        foreach ($rows as $row) {
            $columns[$row['t']][] = ['name' => $row['name'], 'type' => $row['type'], 'key' => $row['key']];
        }

        return $columns;
    }

    /**
     * @return array<string, mixed>
     */
    public function structure(string $db, string $table): array
    {
        $from = Util::backquote($db) . '.' . Util::backquote($table);
        $create = $this->dbi->fetchSingleRow('SHOW CREATE TABLE ' . $from, DatabaseInterface::FETCH_NUM);
        $status = $this->status($db, $table);

        return [
            'view' => ($status['type'] ?? '') === 'VIEW',
            'status' => $status,
            'columns' => $this->columnDetails($db, $table),
            'indexes' => $this->indexes($db, $table),
            'foreignKeys' => $this->foreignKeys($db, $table),
            'triggers' => $this->triggers($db, $table),
            'partitions' => $this->partitions($db, $table),
            'create' => $create[1] ?? '',
        ];
    }

    /**
     * Stored procedures and functions of a database.
     *
     * @return array<int, array<string, mixed>>
     */
    public function routines(string $db): array
    {
        return $this->dbi->fetchResult(
            'SELECT ROUTINE_NAME AS name, ROUTINE_TYPE AS type, DTD_IDENTIFIER AS returns,'
            . ' ROUTINE_COMMENT AS comment, LAST_ALTERED AS altered'
            . ' FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ' . $this->quote($db)
            . ' ORDER BY ROUTINE_TYPE, ROUTINE_NAME'
        );
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function events(string $db): array
    {
        return $this->dbi->fetchResult(
            'SELECT EVENT_NAME AS name, STATUS AS status, EVENT_TYPE AS type, INTERVAL_VALUE AS intervalValue,'
            . ' INTERVAL_FIELD AS intervalField, EXECUTE_AT AS executeAt, LAST_EXECUTED AS lastExecuted'
            . ' FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ' . $this->quote($db)
            . ' ORDER BY EVENT_NAME'
        );
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function triggers(string $db, string $table): array
    {
        return $this->dbi->fetchResult(
            'SELECT TRIGGER_NAME AS name, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event,'
            . ' ACTION_STATEMENT AS statement, DEFINER AS definer'
            . ' FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ' . $this->quote($db)
            . ' AND EVENT_OBJECT_TABLE = ' . $this->quote($table)
            . ' ORDER BY ACTION_TIMING, EVENT_MANIPULATION, ACTION_ORDER'
        );
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function partitions(string $db, string $table): array
    {
        return $this->dbi->fetchResult(
            'SELECT PARTITION_NAME AS name, SUBPARTITION_NAME AS subpartition, PARTITION_METHOD AS method,'
            . ' PARTITION_EXPRESSION AS expression, PARTITION_DESCRIPTION AS description, TABLE_ROWS AS `rows`,'
            . ' DATA_LENGTH AS dataLength, INDEX_LENGTH AS indexLength, PARTITION_COMMENT AS comment'
            . ' FROM information_schema.PARTITIONS WHERE TABLE_SCHEMA = ' . $this->quote($db)
            . ' AND TABLE_NAME = ' . $this->quote($table) . ' AND PARTITION_NAME IS NOT NULL'
            . ' ORDER BY PARTITION_ORDINAL_POSITION, SUBPARTITION_ORDINAL_POSITION'
        );
    }

    /**
     * CREATE statement of a view, trigger, procedure, function or event.
     *
     * @return array<string, mixed>
     */
    public function definition(string $db, string $type, string $name): array
    {
        $columns = [
            'VIEW' => 'Create View',
            'TRIGGER' => 'SQL Original Statement',
            'PROCEDURE' => 'Create Procedure',
            'FUNCTION' => 'Create Function',
            'EVENT' => 'Create Event',
        ];
        if (! isset($columns[$type])) {
            throw new RuntimeException('Tipo de objeto inválido.');
        }

        $row = $this->dbi->fetchSingleRow(
            'SHOW CREATE ' . $type . ' ' . Util::backquote($db) . '.' . Util::backquote($name)
        );
        $sql = is_array($row) ? (string) ($row[$columns[$type]] ?? '') : '';
        if ($sql === '') {
            throw new RuntimeException('No se pudo leer la definición (¿faltan privilegios?).');
        }

        $parameters = [];
        if ($type === 'PROCEDURE' || $type === 'FUNCTION') {
            $parameters = $this->dbi->fetchResult(
                'SELECT PARAMETER_NAME AS name, PARAMETER_MODE AS mode, DTD_IDENTIFIER AS type'
                . ' FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA = ' . $this->quote($db)
                . ' AND SPECIFIC_NAME = ' . $this->quote($name) . ' AND ROUTINE_TYPE = ' . $this->quote($type)
                . ' AND ORDINAL_POSITION > 0 ORDER BY ORDINAL_POSITION'
            );
        }

        return ['sql' => $sql, 'parameters' => $parameters];
    }

    /**
     * Every foreign key of a database (one row per column).
     *
     * @return array<int, array<string, string>>
     */
    public function databaseForeignKeys(string $db): array
    {
        return $this->dbi->fetchResult(
            'SELECT CONSTRAINT_NAME AS name, TABLE_NAME AS t, COLUMN_NAME AS c,'
            . ' REFERENCED_TABLE_SCHEMA AS rdb, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc'
            . ' FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ' . $this->quote($db)
            . ' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION'
        );
    }

    /**
     * @return array<string, string|null>
     */
    public function status(string $db, string $table): array
    {
        $status = $this->dbi->fetchSingleRow(
            'SELECT TABLE_TYPE AS type, ENGINE AS engine, TABLE_COLLATION AS collation, ROW_FORMAT AS rowFormat,'
            . ' TABLE_ROWS AS `rows`, DATA_LENGTH AS dataLength, INDEX_LENGTH AS indexLength, DATA_FREE AS dataFree,'
            . ' AUTO_INCREMENT AS autoIncrement, CREATE_TIME AS created, UPDATE_TIME AS updated, TABLE_COMMENT AS comment'
            . ' FROM information_schema.TABLES WHERE TABLE_SCHEMA = ' . $this->quote($db)
            . ' AND TABLE_NAME = ' . $this->quote($table)
        );

        return is_array($status) ? $status : [];
    }

    /**
     * Columns parsed the same way phpMyAdmin fills its column editor.
     *
     * @return array<int, array<string, mixed>>
     */
    private function columnDetails(string $db, string $table): array
    {
        $tableObj = $this->dbi->getTable($db, $table);
        $columns = [];
        $rows = $this->dbi->fetchResult(
            'SHOW FULL COLUMNS FROM ' . Util::backquote($db) . '.' . Util::backquote($table)
        );
        foreach ($rows as $row) {
            $spec = Util::extractColumnSpec($row['Type']);
            $default = ColumnsDefinition::decorateColumnMetaDefault($row);
            $defaultValue = $default['Default'] ?? $default['DefaultValue'];
            if ($spec['type'] === 'bit') {
                $defaultValue = Util::convertBitDefaultValue($defaultValue);
            }

            $extra = (string) $row['Extra'];
            $attribute = trim($spec['attribute']);
            if (stripos($extra, 'on update current_timestamp') !== false) {
                $attribute = 'on update CURRENT_TIMESTAMP';
            }

            $virtuality = '';
            $expression = '';
            if (preg_match('/^(VIRTUAL|PERSISTENT|STORED)( GENERATED)?$/i', $extra, $match)) {
                $virtuality = strtoupper($match[1]);
                $expressions = $tableObj->getColumnGenerationExpression($row['Field']);
                $expression = is_array($expressions) ? (string) ($expressions[$row['Field']] ?? '') : '';
            }

            $columns[] = [
                'name' => $row['Field'],
                'fullType' => $row['Type'],
                'type' => strtoupper(rtrim((string) preg_replace('/\s+character set\s+\S+/i', '', $spec['type']))),
                'length' => $spec['spec_in_brackets'],
                'attribute' => $attribute,
                'collation' => (string) $row['Collation'],
                'null' => $row['Null'] === 'YES',
                'key' => $row['Key'],
                'default' => $row['Default'],
                'defaultType' => $default['DefaultType'],
                'defaultValue' => (string) $defaultValue,
                'autoIncrement' => stripos($extra, 'auto_increment') !== false,
                'extra' => $extra,
                'comment' => $row['Comment'],
                'virtuality' => $virtuality,
                'expression' => $expression,
            ];
        }

        return $columns;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function indexes(string $db, string $table): array
    {
        $indexes = [];
        foreach (Index::getFromTable($table, $db) as $index) {
            $columns = [];
            foreach ($index->getColumns() as $column) {
                $columns[] = [
                    'name' => $column->getName(),
                    'expression' => $column->getExpression(),
                    'subPart' => $column->getSubPart(),
                    'cardinality' => $column->getCardinality(),
                ];
            }

            $indexes[] = [
                'name' => $index->getName(),
                'choice' => $index->getChoice(),
                'type' => $index->getType(),
                'comment' => $index->getComment(),
                'columns' => $columns,
            ];
        }

        return $indexes;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function foreignKeys(string $db, string $table): array
    {
        $rows = $this->dbi->fetchResult(
            'SELECT k.CONSTRAINT_NAME AS name, k.COLUMN_NAME AS col, k.REFERENCED_TABLE_SCHEMA AS refDb,'
            . ' k.REFERENCED_TABLE_NAME AS refTable, k.REFERENCED_COLUMN_NAME AS refCol,'
            . ' r.DELETE_RULE AS onDelete, r.UPDATE_RULE AS onUpdate'
            . ' FROM information_schema.KEY_COLUMN_USAGE k'
            . ' JOIN information_schema.REFERENTIAL_CONSTRAINTS r'
            . ' ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME'
            . ' AND r.TABLE_NAME = k.TABLE_NAME'
            . ' WHERE k.TABLE_SCHEMA = ' . $this->quote($db) . ' AND k.TABLE_NAME = ' . $this->quote($table)
            . ' AND k.REFERENCED_TABLE_NAME IS NOT NULL'
            . ' ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION'
        );

        $keys = [];
        foreach ($rows as $row) {
            if (! isset($keys[$row['name']])) {
                $keys[$row['name']] = [
                    'name' => $row['name'],
                    'columns' => [],
                    'refDb' => $row['refDb'],
                    'refTable' => $row['refTable'],
                    'refColumns' => [],
                    'onDelete' => $row['onDelete'],
                    'onUpdate' => $row['onUpdate'],
                ];
            }

            $keys[$row['name']]['columns'][] = $row['col'];
            $keys[$row['name']]['refColumns'][] = $row['refCol'];
        }

        return array_values($keys);
    }

    /**
     * Compact text description of a database, used as context for Claude.
     */
    public function summary(string $db): string
    {
        if ($db === '') {
            return '';
        }

        $foreignKeys = [];
        foreach ($this->databaseForeignKeys($db) as $row) {
            $foreignKeys[$row['t']][$row['c']] = $row['rt'] . '.' . $row['rc'];
        }

        $lines = [];
        $length = 0;
        $columnsByTable = $this->columns($db);
        foreach ($columnsByTable as $table => $columns) {
            $parts = [];
            foreach ($columns as $column) {
                $part = $column['name'] . ' ' . $column['type'];
                if ($column['key'] === 'PRI') {
                    $part .= ' PK';
                }

                if (isset($foreignKeys[$table][$column['name']])) {
                    $part .= ' -> ' . $foreignKeys[$table][$column['name']];
                }

                $parts[] = $part;
            }

            $line = $table . '(' . implode(', ', $parts) . ')';
            $length += strlen($line);
            if ($length > self::SUMMARY_MAX_CHARS) {
                $rest = array_slice(array_keys($columnsByTable), count($lines));
                $lines[] = 'More tables (use describe_table): ' . implode(', ', $rest);
                break;
            }

            $lines[] = $line;
        }

        return implode("\n", $lines);
    }

    private function quote(string $value): string
    {
        return "'" . $this->dbi->escapeString($value) . "'";
    }
}
