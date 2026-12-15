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
    git tag "v$(node -p "require('./package.json').version")"
    git push origin HEAD "v$(node -p "require('./package.json').version")"
    @echo "tagged v$(node -p "require('./package.json').version"), the Publish workflow releases it"
