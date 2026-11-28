#!/usr/bin/with-contenv bashio
# Avvio add-on: legge le opzioni, genera la configurazione nginx e avvia il server.
set -e

VW_URL="$(bashio::config 'vaultwarden_url')"
VERIFY="$(bashio::config 'verify_ssl')"
if [ -z "${VW_URL}" ]; then
  bashio::exit.nok "Imposta 'vaultwarden_url' nelle opzioni dell'add-on (es. https://vault.example.lan:7277)"
fi
VW_URL="${VW_URL%/}"
VW_HOST="$(echo "${VW_URL}" | sed -E 's#^https?://([^/:]+).*#\1#')"
SSL_VERIFY="off"; [ "${VERIFY}" = "true" ] && SSL_VERIFY="on"
RESOLVER="$(awk '/^nameserver/{print $2; exit}' /etc/resolv.conf)"
RESOLVER="${RESOLVER:-127.0.0.11}"

sed -e "s#__RESOLVER__#${RESOLVER}#g" -e "s#__VW_URL__#${VW_URL}#g" -e "s#__VW_HOST__#${VW_HOST}#g" -e "s#__SSL_VERIFY__#${SSL_VERIFY}#g" \
  /etc/nginx/tombo.conf.template > /etc/nginx/http.d/tombo.conf
rm -f /etc/nginx/http.d/default.conf

bashio::log.info "Tombo Notes: proxy verso ${VW_URL} (verifica TLS: ${SSL_VERIFY})"
exec nginx -g 'daemon off; error_log /dev/stdout info;'
