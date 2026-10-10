version := `node -p "require('./package.json').version"`

default:
    @just --list

install:
    pnpm install

check:
    pnpm check

build: check
    pnpm build-svelte

dev:
    pnpm dev

whoami:
    pnpm whoami

login:
    pnpm login

release bump='patch': build
    pnpm version {{bump}} --no-git-tag-version
    git add -A
    git commit -m "$(node -p "require('./package.json').version")"
    just publish

publish:
    pnpm whoami >/dev/null 2>&1 || { echo "not signed in to the registry, run just login" >&2; exit 1; }
    pnpm publish --access public
    @echo "published {{version}}"
