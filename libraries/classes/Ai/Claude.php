<?php

declare(strict_types=1);

namespace PhpMyAdmin\Ai;

use RuntimeException;

use function curl_close;
use function curl_error;
use function curl_exec;
use function curl_getinfo;
use function curl_init;
use function curl_setopt_array;
use function is_array;
use function is_string;
use function json_decode;
use function json_encode;

use const CURLINFO_HTTP_CODE;
use const CURLOPT_CONNECTTIMEOUT;
use const CURLOPT_CUSTOMREQUEST;
use const CURLOPT_HTTPHEADER;
use const CURLOPT_POSTFIELDS;
use const CURLOPT_RETURNTRANSFER;
use const CURLOPT_TIMEOUT;
use const JSON_UNESCAPED_UNICODE;

/**
 * Minimal client for the Anthropic Messages API.
 */
final class Claude
{
    private const BASE_URL = 'https://api.anthropic.com/v1/';
    private const API_VERSION = '2023-06-01';

    /** @var string */
    private $apiKey;

    public function __construct(string $apiKey)
    {
        if ($apiKey === '') {
            throw new RuntimeException('La IA no está habilitada: el administrador debe definir $cfg[\'AiApiKey\'] en config.inc.php.');
        }

        $this->apiKey = $apiKey;
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return array<string, mixed>
     */
    public function messages(array $payload, int $timeout = 180): array
    {
        return $this->request('POST', 'messages', $payload, $timeout);
    }

    /**
     * @return string[] model ids, newest first
     */
    public function models(): array
    {
        $response = $this->request('GET', 'models?limit=100', null, 20);
        $models = [];
        foreach ($response['data'] ?? [] as $model) {
            if (! is_array($model) || ! is_string($model['id'] ?? null)) {
                continue;
            }

            $models[] = $model['id'];
        }

        return $models;
    }

    /**
     * Concatenated text blocks of a Messages API response.
     *
     * @param array<string, mixed> $response
     */
    public static function text(array $response): string
    {
        $text = '';
        foreach ($response['content'] ?? [] as $block) {
            if (($block['type'] ?? '') !== 'text') {
                continue;
            }

            $text .= $block['text'];
        }

        return $text;
    }

    /**
     * @param array<string, mixed>|null $body
     *
     * @return array<string, mixed>
     */
    private function request(string $method, string $path, ?array $body, int $timeout): array
    {
        $curl = curl_init(self::BASE_URL . $path);
        $options = [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_HTTPHEADER => [
                'content-type: application/json',
                'x-api-key: ' . $this->apiKey,
                'anthropic-version: ' . self::API_VERSION,
            ],
        ];
        if ($body !== null) {
            $options[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE);
        }

        curl_setopt_array($curl, $options);
        $raw = curl_exec($curl);
        $status = (int) curl_getinfo($curl, CURLINFO_HTTP_CODE);
        $error = curl_error($curl);
        curl_close($curl);

        if (! is_string($raw)) {
            throw new RuntimeException('No se pudo conectar con Claude: ' . $error);
        }

        $data = json_decode($raw, true);
        if (! is_array($data)) {
            throw new RuntimeException('Respuesta inválida de Claude (HTTP ' . $status . ').');
        }

        if ($status >= 400 || ($data['type'] ?? '') === 'error') {
            $message = $data['error']['message'] ?? ('HTTP ' . $status);
            throw new RuntimeException('Claude: ' . $message);
        }

        return $data;
    }
}
