DOCKER ?= docker
COMPOSE := $(DOCKER) compose

.PHONY: up down reset logs test e2e lint typecheck install

node_modules: package.json pnpm-lock.yaml
	pnpm install --frozen-lockfile
	pnpm --filter @switchboard/api db:generate
	@touch node_modules

install: node_modules

## Build and start db, api, web and mailpit, then wait until all are healthy.
up:
	$(COMPOSE) up -d --build --wait --wait-timeout 180

down:
	$(COMPOSE) down

## Drop the database, re-run every migration and load the seed data.
reset:
	$(COMPOSE) exec -T api pnpm db:reset

logs:
	$(COMPOSE) logs -f --tail=100 api web

## API unit and integration tests (needs the db service running).
test: node_modules
	pnpm test

## Browser smoke tests against the running stack.
e2e: node_modules
	pnpm exec playwright install chromium
	pnpm e2e

lint: node_modules
	pnpm lint

typecheck: node_modules
	pnpm typecheck
