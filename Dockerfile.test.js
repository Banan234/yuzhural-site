// Файл проверяет Dockerfile на ожидаемые стадии сборки, команды, права пользователя и production-настройки.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const NON_ROOT_NODE_STAGES = new Set(['deps', 'build', 'prod-deps']);

function parseDockerfileStages(source) {
  const stages = [];
  let currentStage = null;
  let currentUser = 'root';

  source.split('\n').forEach((line, index) => {
    const trimmedLine = line.trim();
    const fromMatch = trimmedLine.match(/^FROM\s+\S+\s+AS\s+(\S+)/i);

    if (fromMatch) {
      currentStage = {
        name: fromMatch[1],
        instructions: [],
      };
      stages.push(currentStage);
      currentUser = 'root';
      return;
    }

    if (!currentStage) return;

    const userMatch = trimmedLine.match(/^USER\s+(\S+)/i);
    if (userMatch) {
      currentUser = userMatch[1];
    }

    currentStage.instructions.push({
      line: index + 1,
      text: trimmedLine,
      user: currentUser,
    });
  });

  return stages;
}

describe('Dockerfile', () => {
  it('uses the same supported Node version locally, in CI and every Node image stage', () => {
    const version = readFileSync('.nvmrc', 'utf8').trim();
    const major = Number(version.split('.')[0]);
    expect(major).toBe(24);
    const source = readFileSync('Dockerfile', 'utf8');
    expect(source).toContain(`ARG NODE_VERSION=${version}`);
    const nodeStages = source.match(/^FROM node:[^\n]+/gm);
    expect(nodeStages).toHaveLength(4);
    expect(
      nodeStages.every((stage) => stage.includes('node:${NODE_VERSION}-slim'))
    ).toBe(true);
    expect(readFileSync('.github/workflows/ci.yml', 'utf8')).toContain(
      "node-version-file: '.nvmrc'"
    );
    expect(JSON.parse(readFileSync('package.json', 'utf8')).engines.node).toBe(
      `>=${version} <${major + 1}`
    );
    expect(
      JSON.parse(readFileSync('package-lock.json', 'utf8')).packages[''].engines
        .node
    ).toBe(`>=${version} <${major + 1}`);
  });

  it('runs dependency and build stage instructions as node user', () => {
    const source = readFileSync('Dockerfile', 'utf8');
    const failures = [];

    for (const stage of parseDockerfileStages(source)) {
      if (!NON_ROOT_NODE_STAGES.has(stage.name)) continue;

      for (const instruction of stage.instructions) {
        if (/^(RUN|COPY)\b/.test(instruction.text)) {
          if (instruction.user !== 'node') {
            failures.push(
              `${stage.name}:${instruction.line} ${instruction.text} runs as ${instruction.user}`
            );
          }
        }

        if (/^COPY\b/.test(instruction.text)) {
          if (!instruction.text.includes('--chown=node:node')) {
            failures.push(
              `${stage.name}:${instruction.line} ${instruction.text} must use --chown=node:node`
            );
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('uses an installed HTTP client for web healthcheck', () => {
    const source = readFileSync('Dockerfile', 'utf8');
    const webStage = source.slice(
      source.indexOf('FROM nginx:${NGINX_BASE_VERSION}-alpine AS web')
    );

    expect(source).toContain('FROM nginx:${NGINX_BASE_VERSION}-alpine AS web');
    expect(webStage).toContain('RUN apk add --no-cache curl');
    expect(webStage).toContain(
      'CMD curl -fsS http://127.0.0.1/healthz || exit 1'
    );
    expect(webStage).not.toMatch(/\bwget\b/);
  });

  it('builds and loads nginx hardening and brotli dynamic modules', () => {
    const source = readFileSync('Dockerfile', 'utf8');

    expect(source).toContain('FROM nginx:${NGINX_BASE_VERSION}-alpine AS brotli-builder');
    expect(source).toContain(
      'curl -fsSL -o nginx.tar.gz "https://nginx.org/download/nginx-${NGINX_VERSION}.tar.gz"'
    );
    expect(source).toContain(
      'https://codeload.github.com/google/ngx_brotli/tar.gz/53e0fb55f250f48fe80c0ddbf6c0f7103cdbaae1'
    );
    expect(source).toContain(
      'https://codeload.github.com/openresty/headers-more-nginx-module/tar.gz/21066f7eed72e4de4f6ec47b93e8d5f36c38b84a'
    );
    for (const checksum of [
      '27a4352dae4ba4922f9f013f3f0d02359aceeef2701872efa42849c3ba05457a',
      '113b9685dfc14dd2f3360d077283266eec2fbdfb0fe3e5600f11be151da0d68e',
      '52f3f4dc1b34efa887155e92398052bf477702b2753585fe3482e2dd0136ea62',
    ]) expect(source).toContain(checksum);
    expect(source).toContain('sha256sum -c -');
    expect(source).toContain('https://codeload.github.com/google/brotli/tar.gz/db24a98aed38a16de78cc05ca15cdd8dc2a0d92d');
    expect(source).not.toContain('git clone');
    expect(source).toContain(
      'cmake -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF ..;'
    );
    expect(source).toContain(
      'cmake --build . --config Release --target brotlienc;'
    );
    expect(source).toContain(
      './configure --with-compat --add-dynamic-module=/tmp/ngx_brotli --add-dynamic-module=/tmp/headers-more-nginx-module'
    );
    expect(source).toContain('make modules');
    expect(source).toContain(
      'COPY --from=brotli-builder /tmp/nginx-modules/ /etc/nginx/modules/'
    );
    expect(source).toContain(
      "echo 'load_module modules/ngx_http_brotli_filter_module.so;'"
    );
    expect(source).toContain(
      "echo 'load_module modules/ngx_http_brotli_static_module.so;'"
    );
    expect(source).toContain(
      "echo 'load_module modules/ngx_http_headers_more_filter_module.so;'"
    );
    expect(source).not.toContain('nginx-mod-http-brotli');
  });

  it('accepts build-time frontend environment for release-specific images', () => {
    const source = readFileSync('Dockerfile', 'utf8');
    const stage = parseDockerfileStages(source).find(
      ({ name }) => name === 'build'
    );
    expect(stage).toBeDefined();
    const buildStage = stage.instructions.map(({ text }) => text).join('\n');

    for (const argName of [
      'SITE_URL',
      'VITE_SITE_URL',
      'VITE_YANDEX_METRIKA_ID',
      'VITE_SENTRY_DSN',
      'VITE_SENTRY_ENVIRONMENT',
      'VITE_SENTRY_RELEASE',
      'VITE_SENTRY_TRACES_SAMPLE_RATE',
    ]) {
      expect(buildStage).toContain(`ARG ${argName}`);
      expect(buildStage).toContain(`${argName}=$${argName}`);
    }
  });

  it('ships src/lib helpers in the runtime image for price import prerender', () => {
    const source = readFileSync('Dockerfile', 'utf8');
    const stage = parseDockerfileStages(source).find(
      ({ name }) => name === 'runtime'
    );
    expect(stage).toBeDefined();
    const runtimeStage = stage.instructions.map(({ text }) => text).join('\n');

    expect(runtimeStage).toContain('COPY src/lib ./src/lib');
    expect(runtimeStage).toContain('COPY scripts ./scripts');
    expect(runtimeStage).toContain('COPY shared ./shared');
    expect(runtimeStage).toContain(
      'COPY --from=build /home/node/app/dist/index.html ./dist/index.html'
    );
  });
});
