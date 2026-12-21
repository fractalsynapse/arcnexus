ARG ARC_PLATFORM_IMAGE=arcnexus-platform-review
FROM ${ARC_PLATFORM_IMAGE} AS bubblewrap
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc libc6-dev libcap-dev libselinux1-dev meson ninja-build pkg-config xz-utils \
    && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:0e85c8702248b8dd64144f594147553650cdd0e4c951690345faace79c217c4d \
    https://github.com/containers/bubblewrap/releases/download/v0.13.1/bubblewrap-0.13.1.tar.xz /tmp/bubblewrap.tar.xz
RUN mkdir /tmp/bubblewrap \
    && tar -xJf /tmp/bubblewrap.tar.xz -C /tmp/bubblewrap --strip-components=1 \
    && meson setup /tmp/bubblewrap/build /tmp/bubblewrap -Dtests=false -Dman=disabled -Dbash_completion=disabled -Dselinux=enabled \
    && meson compile -C /tmp/bubblewrap/build bwrap

FROM ${ARC_PLATFORM_IMAGE}
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates bash gh git jq libcap2 libselinux1 ripgrep \
    && rm -rf /var/lib/apt/lists/* \
    && ln -s /usr/local/bin/node /usr/local/bin/npm /usr/bin/
COPY --from=bubblewrap --chmod=0755 /tmp/bubblewrap/build/bwrap /usr/bin/bwrap
RUN mv /app /usr/local/lib/arcnexus \
    && ln -s /usr/local/lib/arcnexus /app \
    && chmod +x /usr/local/lib/arcnexus/dist/apps/host/src/assembly-client.js \
    && chmod +x /usr/local/lib/arcnexus/dist/apps/cli/src/index.js \
    && ln -s /usr/local/lib/arcnexus/dist/apps/cli/src/index.js /usr/local/bin/arcnexus \
    && test -x "$(command -v arcnexus)"
RUN bash --noprofile --norc -ec 'for tool in rg jq git node npm; do command -v "$tool"; done; printf "%s\n" "$BASH_VERSION"'
ARG ARC_CODEX_VERSION
RUN test -n "${ARC_CODEX_VERSION}" && npm install --global "@openai/codex@${ARC_CODEX_VERSION}"
ENV PLAYWRIGHT_BROWSERS_PATH=/usr/local/share/arcnexus/playwright
# Seed the non-root offline verification cache from the platform lock, without installing candidate scripts.
RUN mkdir /tmp/verification-cache && cd /tmp/verification-cache \
    && cp /app/package*.json . \
    && npm ci --include=dev --ignore-scripts --no-fund --no-audit --cache=/home/node/.npm \
    && ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && chmod -R a+rX "$PLAYWRIGHT_BROWSERS_PATH" && rm -rf /var/lib/apt/lists/* \
    && chown -R node:node /home/node/.npm && rm -rf /tmp/verification-cache
LABEL io.arcnexus.worker="host"
USER node
ENTRYPOINT ["node", "/app/dist/apps/host/src/main.js"]
CMD []
