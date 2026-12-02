FROM ghcr.io/imputnet/cobalt:11

COPY --chmod=0755 entrypoint.sh /usr/local/bin/angimom-cobalt-entry.sh

EXPOSE 3000

ENTRYPOINT ["/bin/sh", "/usr/local/bin/angimom-cobalt-entry.sh"]
