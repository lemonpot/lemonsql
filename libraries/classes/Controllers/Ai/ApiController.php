<?php

declare(strict_types=1);

namespace PhpMyAdmin\Controllers\Ai;

use PhpMyAdmin\Ai\Assistant;
use PhpMyAdmin\Ai\Claude;
use PhpMyAdmin\Ai\QueryRunner;
use PhpMyAdmin\Ai\Schema;
use PhpMyAdmin\Ai\Search;
use PhpMyAdmin\Ai\ServerAdmin;
use PhpMyAdmin\Ai\StructureEditor;
use PhpMyAdmin\Controllers\AbstractController;
use PhpMyAdmin\Core;
use PhpMyAdmin\DatabaseInterface;
use PhpMyAdmin\Http\ServerRequest;
use PhpMyAdmin\ResponseRenderer;
use PhpMyAdmin\SqlParser\Utils\Formatter;
use PhpMyAdmin\Template;
use RuntimeException;
use Throwable;

use function array_filter;
use function array_values;
use function count;
use function implode;
use function is_array;
use function is_string;
use function json_decode;
use function json_encode;
use function max;
use function min;
use function preg_match;
use function preg_replace;
use function session_write_close;

use const JSON_INVALID_UTF8_SUBSTITUTE;
use const JSON_PARTIAL_OUTPUT_ON_ERROR;
use const JSON_UNESCAPED_UNICODE;

/**
 * JSON API used by the AI interface. Runs after phpMyAdmin authentication,
 * so every query uses the logged in MySQL user and its privileges.
 */
final class ApiController extends AbstractController
{
    /** @var DatabaseInterface */
    private $dbi;

    /** @var QueryRunner */
    private $runner;

    /** @var Schema */
    private $schema;

    public function __construct(ResponseRenderer $response, Template $template, DatabaseInterface $dbi)
    {
        parent::__construct($response, $template);
        $this->dbi = $dbi;
        $this->runner = new QueryRunner($dbi);
        $this->schema = new Schema($dbi);
    }

    public function __invoke(ServerRequest $request): void
    {
        $this->response->disable();
        // Long queries and Claude calls must not block other requests of the same session.
        session_write_close();

        $action = $request->getParsedBodyParam('action');
        $payload = json_decode((string) $request->getParsedBodyParam('payload', '{}'), true);

        try {
            if (! is_string($action) || $action === '') {
                throw new RuntimeException('Sesión inválida o expirada. Recarga la página.');
            }

            $output = ['ok' => true, 'data' => $this->handle($action, is_array($payload) ? $payload : [])];
        } catch (Throwable $exception) {
            $output = ['ok' => false, 'error' => $exception->getMessage()];
        }

        Core::headerJSON();
        echo json_encode($output, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR);
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return mixed
     */
    private function handle(string $action, array $payload)
    {
        $db = $this->string($payload, 'db');

        switch ($action) {
            case 'databases':
                return $this->schema->databases();

            case 'tables':
                return [
                    'tables' => $this->schema->tables($db),
                    'columns' => $this->schema->columns($db),
                    'routines' => $this->schema->routines($db),
                    'events' => $this->schema->events($db),
                ];

            case 'structure':
                return $this->schema->structure($db, $this->string($payload, 'table'));

            case 'definition':
                return $this->schema->definition($db, $this->string($payload, 'type'), $this->string($payload, 'name'));

            case 'replaceObject':
                return $this->replaceObject(
                    $db,
                    $this->string($payload, 'type'),
                    $this->string($payload, 'name'),
                    $this->string($payload, 'sql')
                );

            case 'designer':
                return [
                    'tables' => $this->schema->tables($db),
                    'columns' => $this->schema->columns($db),
                    'foreignKeys' => $this->schema->databaseForeignKeys($db),
                ];

            case 'search':
                return (new Search($this->dbi))->run(
                    $db,
                    $this->string($payload, 'term'),
                    (int) ($payload['type'] ?? 1),
                    is_array($payload['tables'] ?? null) ? array_values(array_filter($payload['tables'], 'is_string')) : [],
                    $this->string($payload, 'column')
                );

            case 'server':
                return $this->server($this->string($payload, 'section'), $payload);

            case 'adminSql':
                return [
                    'statements' => (new ServerAdmin($this->dbi, $this->schema))->sql(
                        $this->string($payload, 'op'),
                        is_array($payload['input'] ?? null) ? $payload['input'] : []
                    ),
                ];

            case 'structureOptions':
                return $this->structureEditor()->options();

            case 'structureSql':
                return [
                    'statements' => $this->structureEditor()->sql(
                        $db,
                        $this->string($payload, 'table'),
                        $this->string($payload, 'op'),
                        is_array($payload['input'] ?? null) ? $payload['input'] : []
                    ),
                ];

            case 'query':
                // "statements" are run whole (reviewed structure changes, routine bodies); "sql" is split.
                $statements = is_array($payload['statements'] ?? null)
                    ? array_values(array_filter($payload['statements'], 'is_string'))
                    : null;
                $sql = $statements === null ? $this->string($payload, 'sql') : implode(";\n", $statements);
                if (empty($payload['confirmed'])) {
                    $reason = $this->runner->destructiveReason($sql);
                    if ($reason !== null) {
                        return ['confirm' => $reason];
                    }
                }

                $this->runner->useDatabase($db);

                return ['results' => $statements === null ? $this->runner->run($sql) : $this->runner->runStatements($statements)];

            case 'format':
                return Formatter::format($this->string($payload, 'sql'), ['type' => 'text']);

            case 'browse':
                return $this->runner->browse(
                    $db,
                    $this->string($payload, 'table'),
                    max(0, (int) ($payload['offset'] ?? 0)),
                    min(QueryRunner::MAX_ROWS, max(1, (int) ($payload['limit'] ?? 200))),
                    $this->string($payload, 'where'),
                    $this->string($payload, 'orderBy'),
                    $this->string($payload, 'orderDir')
                );

            case 'save':
                return $this->runner->save(
                    $db,
                    $this->string($payload, 'table'),
                    is_array($payload['changes'] ?? null) ? $payload['changes'] : [],
                    ! empty($payload['execute'])
                );

            case 'models':
                return $this->claude($payload)->models();

            case 'chat':
                return $this->assistant()->chat(
                    $this->claude($payload),
                    $this->model($payload),
                    is_array($payload['messages'] ?? null) ? $payload['messages'] : [],
                    $db
                );

            case 'tool':
                return $this->assistant()->runTool(
                    $this->string($payload, 'name'),
                    is_array($payload['input'] ?? null) ? $payload['input'] : [],
                    $db,
                    ! empty($payload['approved'])
                );

            case 'complete':
                return $this->assistant()->complete(
                    $this->claude($payload),
                    $this->model($payload),
                    $this->string($payload, 'prefix'),
                    $this->string($payload, 'suffix'),
                    $db
                );

            case 'generate':
                return $this->assistant()->generate(
                    $this->claude($payload),
                    $this->model($payload),
                    $this->string($payload, 'instruction'),
                    $this->string($payload, 'sql'),
                    $this->string($payload, 'error'),
                    $db
                );
        }

        throw new RuntimeException('Acción desconocida: ' . $action);
    }

    private function assistant(): Assistant
    {
        return new Assistant($this->dbi, $this->runner, $this->schema);
    }

    private function structureEditor(): StructureEditor
    {
        return new StructureEditor($this->dbi, $this->schema);
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return mixed
     */
    private function server(string $section, array $payload)
    {
        $admin = new ServerAdmin($this->dbi, $this->schema);
        switch ($section) {
            case 'databases':
                return $admin->databases();

            case 'processes':
                return $admin->processes();

            case 'status':
                return $admin->status();

            case 'variables':
                return $admin->variables();

            case 'users':
                return $admin->users();

            case 'grants':
                return $admin->grants($this->string($payload, 'user'), $this->string($payload, 'host'));
        }

        throw new RuntimeException('Sección desconocida: ' . $section);
    }

    /**
     * Saves an edited view, trigger, routine or event. Uses CREATE OR REPLACE where the
     * server supports it; otherwise drops the object and restores it if the new one fails.
     *
     * @return array<string, mixed>
     */
    private function replaceObject(string $db, string $type, string $name, string $sql): array
    {
        if (! preg_match('/^\s*CREATE\s/i', $sql)) {
            throw new RuntimeException('La definición debe empezar con CREATE.');
        }

        $original = $this->schema->definition($db, $type, $name)['sql'];
        $this->runner->useDatabase($db);

        $orReplace = $type === 'VIEW' || ($this->dbi->isMariaDB() && $this->dbi->getVersion() >= 100104);
        if ($orReplace) {
            if (! preg_match('/^\s*CREATE\s+OR\s+REPLACE\s/i', $sql)) {
                $sql = (string) preg_replace('/^\s*CREATE\s/i', 'CREATE OR REPLACE ', $sql);
            }

            return ['results' => $this->runner->runStatements([$sql])];
        }

        $drop = $this->structureEditor()->sql($db, '', 'dropObject', ['type' => $type, 'name' => $name]);
        $results = $this->runner->runStatements([$drop[0], $sql]);
        if (count($results) === 2 && isset($results[1]['error'])) {
            $restore = $this->runner->execute($original, 0);
            $results[1]['restored'] = ! isset($restore['error']);
            if (! $results[1]['restored']) {
                $results[1]['original'] = $original;
            }
        }

        return ['results' => $results];
    }

    /**
     * @param array<string, mixed> $payload
     */
    private function claude(array $payload): Claude
    {
        $serverKey = $GLOBALS['cfg']['AiApiKey'] ?? '';

        return new Claude(is_string($serverKey) && $serverKey !== '' ? $serverKey : $this->string($payload, 'apiKey'));
    }

    /**
     * @param array<string, mixed> $payload
     */
    private function model(array $payload): string
    {
        $model = $this->string($payload, 'model');
        if ($model === '') {
            throw new RuntimeException('Selecciona un modelo de Claude en Ajustes.');
        }

        return $model;
    }

    /**
     * @param array<string, mixed> $payload
     */
    private function string(array $payload, string $key): string
    {
        return is_string($payload[$key] ?? null) ? $payload[$key] : '';
    }
}
