// Generated Dockerfiles for repos that don't ship one. Each has the stages the pipeline runs in order:
// deps (install) → test (run tests) → runtime (final image). Runtimes run as non-root.
import fs from "node:fs";
import path from "node:path";

const sh = (cmd) => JSON.stringify(["sh", "-c", cmd]);

const TEMPLATES = {
  "Node.js": (a) => `FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM deps AS test
COPY . .
RUN ${a.test_cmd || "npm test --if-present"}

FROM deps AS build
COPY . .
RUN ${a.build_cmd || "npm run build --if-present"}

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=${a.container_port}
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE ${a.container_port}
CMD ${sh(a.start_cmd || "npm start")}
`,
  Python: (a) => `FROM python:3.12-slim AS deps
WORKDIR /app
ENV PIP_NO_CACHE_DIR=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements*.txt ./
RUN pip install -r requirements.txt

FROM deps AS test
COPY . .
RUN ${a.test_cmd || "if [ -d tests ]; then python -m pytest -q; fi"}

FROM deps AS runtime
COPY . .
RUN useradd -u 1000 -m app && chown -R app /app
USER 1000
EXPOSE ${a.container_port}
CMD ${sh(a.start_cmd || `uvicorn main:app --host 0.0.0.0 --port ${a.container_port}`)}
`,
  PHP: (a) => `FROM composer:2 AS deps
WORKDIR /app
COPY . .
RUN if [ -f composer.json ]; then composer install --no-dev --no-interaction --prefer-dist; fi

FROM deps AS test
RUN ${a.test_cmd || "if [ -x vendor/bin/phpunit ]; then vendor/bin/phpunit; fi"}

FROM php:8.3-apache AS runtime
RUN docker-php-ext-install pdo_mysql pdo_pgsql 2>/dev/null || docker-php-ext-install pdo_mysql \\
 && sed -i 's/Listen 80/Listen ${a.container_port}/' /etc/apache2/ports.conf \\
 && sed -i 's/:80>/:${a.container_port}>/' /etc/apache2/sites-available/000-default.conf
COPY --from=deps --chown=www-data:www-data /app /var/www/html
USER www-data
EXPOSE ${a.container_port}
`,
  Ruby: (a) => `FROM ruby:3.3-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends build-essential libpq-dev && rm -rf /var/lib/apt/lists/*
COPY Gemfile* ./
RUN bundle install

FROM deps AS test
COPY . .
RUN ${a.test_cmd || "if [ -d spec ]; then bundle exec rspec; fi"}

FROM deps AS runtime
COPY . .
RUN useradd -u 1000 -m app && chown -R app /app
USER 1000
EXPOSE ${a.container_port}
CMD ${sh(a.start_cmd || `bundle exec puma -p ${a.container_port}`)}
`,
  Static: (a) => `FROM alpine:3.20 AS deps
WORKDIR /site
COPY . .

FROM deps AS test
RUN ${a.test_cmd || "test -f index.html || test -f public/index.html"}

FROM nginxinc/nginx-unprivileged:1.26-alpine AS runtime
COPY --from=deps /site /usr/share/nginx/html
EXPOSE 8080
`,
};

export function stackFamily(stack = "") {
  const s = stack.toLowerCase();
  if (s.includes("python") || s.includes("fastapi") || s.includes("django")) return "Python";
  if (s.includes("php") || s.includes("laravel") || s.includes("wordpress")) return "PHP";
  if (s.includes("ruby") || s.includes("rails")) return "Ruby";
  if (s.includes("static")) return "Static";
  return "Node.js";
}

export function generatedDockerfile(app) {
  return TEMPLATES[stackFamily(app.stack)](app);
}

// Decide which Dockerfile to build and which stages it offers.
export function resolveDockerfile(dir, app) {
  const own = dir && fs.existsSync(path.join(dir, "Dockerfile")) ? fs.readFileSync(path.join(dir, "Dockerfile"), "utf8") : null;
  const text = own ?? generatedDockerfile(app);
  const has = (stage) => new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${stage}\\b`, "im").test(text);
  return { generated: !own, text, stages: { deps: has("deps"), test: has("test"), runtime: has("runtime") } };
}
