ARG ARC_PLATFORM_IMAGE=arcnexus-platform-review
FROM postgres:18.7-bookworm@sha256:e742a2668255221388004f3a42b6150a2103f5054ab3a4a93ae9e4f01e551c35 AS test-postgres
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
    && apt-get install -y --no-install-recommends ca-certificates gh git libcap2 libselinux1 libnuma1 liburing2 libldap-2.5-0 libicu72 libxml2 libpam0g libgssapi-krb5-2 \
    && rm -rf /var/lib/apt/lists/* \
    && ln -s /usr/local/bin/node /usr/local/bin/npm /usr/bin/
COPY --from=bubblewrap --chmod=0755 /tmp/bubblewrap/build/bwrap /usr/bin/bwrap
COPY --from=test-postgres /usr/lib/postgresql/18 /usr/lib/postgresql/18
COPY --from=test-postgres /usr/share/postgresql/18 /usr/share/postgresql/18
COPY --from=test-postgres /usr/share/postgresql/postgresql.conf.sample /usr/share/postgresql/postgresql.conf.sample
COPY --from=test-postgres /usr/lib/*/libpq.so.5* /usr/lib/postgresql/18/lib/
RUN mv /app /usr/local/lib/arcnexus \
    && ln -s /usr/local/lib/arcnexus /app \
    && chmod +x /usr/local/lib/arcnexus/dist/apps/cli/src/index.js \
    && ln -s /usr/local/lib/arcnexus/dist/apps/cli/src/index.js /usr/local/bin/arcnexus \
    && test -x "$(command -v arcnexus)" \
    && LD_LIBRARY_PATH=/usr/lib/postgresql/18/lib /usr/lib/postgresql/18/bin/initdb --version
ARG ARC_CODEX_VERSION
RUN test -n "${ARC_CODEX_VERSION}" && npm install --global "@openai/codex@${ARC_CODEX_VERSION}"
LABEL io.arcnexus.worker="host"
USER node
ENTRYPOINT ["node", "/app/dist/apps/host/src/main.js"]
CMD []
