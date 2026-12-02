FROM ghcr.io/imputnet/cobalt:11

COPY entrypoint.sh /usr/local/bin/angimom-cobalt-entry.sh
RUN chmod 755 /usr/local/bin/angimom-cobalt-entry.sh

EXPOSE 3000

ENTRYPOINT ["/usr/local/bin/angimom-cobalt-entry.sh"]
