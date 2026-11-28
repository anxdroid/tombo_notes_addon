ARG BUILD_FROM
FROM ${BUILD_FROM}

# nginx: serve la web app (Ingress) e fa da proxy verso Vaultwarden (stesso origine → niente CORS).
RUN apk add --no-cache nginx

COPY rootfs /
COPY web /var/www/tombo
RUN chmod a+x /run.sh

CMD [ "/run.sh" ]
