<?php

declare(strict_types=1);

namespace PhpMyAdmin\Ai;

use PhpMyAdmin\DatabaseInterface;
use PhpMyAdmin\Util;
use RuntimeException;

use function array_intersect;
use function explode;
use function implode;
use function strlen;

/**
 * Database-wide search with the same modes and SQL as phpMyAdmin's Database\Search,
 * returning data instead of HTML.
 */
final class Search
{
    /** @var DatabaseInterface */
    private $dbi;

    public function __construct(DatabaseInterface $dbi)
    {
        $this->dbi = $dbi;
    }

    /**
     * @param int      $type   1: any word, 2: all words, 3: exact phrase (substring), 4: exact value, 5: regular expression
     * @param string[] $tables
     *
     * @return array<string, mixed>
     */
    public function run(string $db, string $term, int $type, array $tables, string $column): array
    {
        if ($term === '') {
            throw new RuntimeException('Escribe qué quieres buscar.');
        }

        if ($type < 1 || $type > 5) {
            $type = 1;
        }

        $allTables = $this->dbi->getTables($db);
        $tables = $tables === [] ? $allTables : array_intersect($tables, $allTables);

        $results = [];
        $total = 0;
        foreach ($tables as $table) {
            $where = $this->whereClause($db, $table, $term, $type, $column);
            $count = (int) $this->dbi->fetchValue(
                'SELECT COUNT(*) FROM ' . Util::backquote($db) . '.' . Util::backquote($table) . ' WHERE ' . $where
            );
            $total += $count;
            $results[] = ['table' => $table, 'count' => $count, 'where' => $where];
        }

        return ['results' => $results, 'total' => $total];
    }

    private function whereClause(string $db, string $table, string $term, int $type, string $onlyColumn): string
    {
        $operator = $type === 5 ? 'REGEXP' : 'LIKE';
        $wildcard = $type < 4 ? '%' : '';
        $escaped = $this->dbi->escapeString($term);
        $words = $type > 2 ? [$escaped] : explode(' ', $escaped);

        $columns = [];
        foreach ($this->dbi->getColumns($db, $table) as $column) {
            if ($onlyColumn === '' || $column['Field'] === $onlyColumn) {
                $columns[] = 'CONVERT(' . Util::backquote($column['Field']) . ' USING utf8)';
            }
        }

        $clauses = [];
        foreach ($words as $word) {
            if (strlen($word) === 0 || $columns === []) {
                continue;
            }

            $perColumn = [];
            foreach ($columns as $column) {
                $perColumn[] = $column . ' ' . $operator . " '" . $wildcard . $word . $wildcard . "'";
            }

            $clauses[] = implode(' OR ', $perColumn);
        }

        if ($clauses === []) {
            return 'FALSE';
        }

        return '(' . implode($type === 1 ? ') OR (' : ') AND (', $clauses) . ')';
    }
}
