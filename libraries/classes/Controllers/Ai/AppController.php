<?php

declare(strict_types=1);

namespace PhpMyAdmin\Controllers\Ai;

use PhpMyAdmin\Controllers\AbstractController;
use PhpMyAdmin\Url;

use function basename;
use function filemtime;
use function glob;
use function max;

use const GLOB_BRACE;
use const ROOT_PATH;

/**
 * Serves the AI interface (a single page app talking to ApiController).
 */
final class AppController extends AbstractController
{
    public function __invoke(): void
    {
        global $cfg;

        $version = 0;
        $modules = [];
        foreach (glob(ROOT_PATH . 'ai/*.{js,css}', GLOB_BRACE) ?: [] as $file) {
            $version = max($version, (int) filemtime($file));
            $modules[] = basename($file);
        }

        $this->response->disable();
        $this->render('ai/app', [
            'token' => $_SESSION[' PMA_token '],
            'api_url' => Url::getFromRoute('/ai/api'),
            'classic_url' => Url::getFromRoute('/'),
            'logout_url' => Url::getFromRoute('/logout'),
            'version' => $version,
            'modules' => $modules,
            'user' => $cfg['Server']['user'],
            'host' => $cfg['Server']['host'],
            'has_server_key' => ($cfg['AiApiKey'] ?? '') !== '',
        ]);
    }
}
