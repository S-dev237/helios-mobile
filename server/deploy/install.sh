#!/bin/sh
# Run as root on the server (Debian 13, with nginx, PostgreSQL 17 and Node 22) by publish.sh. It can be run again: what is
# there already is kept, passwords included, and a new version that does not answer gives way to the previous one.
set -eu
address=$1
cd "$(dirname "$0")/.."
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
step() { echo "== $*"; }
secret() { openssl rand -hex 24; }
sql() { (cd / && runuser -u postgres -- psql -qtA -v ON_ERROR_STOP=1 "$@"); }

step packages
if [ ! -f /etc/apt/sources.list.d/grafana.list ]; then
  install -d /etc/apt/keyrings
  curl -fsS -o /etc/apt/keyrings/grafana.asc https://apt.grafana.com/gpg-full.key
  echo 'deb [signed-by=/etc/apt/keyrings/grafana.asc] https://apt.grafana.com stable main' >/etc/apt/sources.list.d/grafana.list
  apt-get update -q >/dev/null
fi
apt-get install -qy --no-install-recommends --no-upgrade mosquitto grafana python3-venv >/dev/null
id helios >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin helios
install -d -m 755 /opt/helios /etc/helios

step settings
umask 077
if [ ! -f /etc/helios/server.env ]; then
  app=$(secret) grafana=$(secret) broker=$(secret) demo=$(secret)
  # Typed by hand on a phone: no letter that looks like another.
  key=$(tr -dc 'abcdefghjkmnpqrstuvwxyz23456789' </dev/urandom | head -c 24 | sed 's/..../&-/g; s/-$//')
  application=$(cat /proc/sys/kernel/random/uuid)
  cat >/etc/helios/grafana.env <<EOF
HELIOS_DB=127.0.0.1:5432
HELIOS_DB_PASSWORD=$grafana
GF_SECURITY_ADMIN_PASSWORD=$(secret)
EOF
  cat >/etc/helios/demo.env <<EOF
MQTT_URL=mqtt://demo:$demo@127.0.0.1:1883
CHIRPSTACK_APPLICATION_ID=$application
DEV_EUI=70b3d57ed0000001
EOF
  cat >/etc/helios/server.env <<EOF
DATABASE_URL=postgres://helios_app:$app@127.0.0.1:5432/helios
MQTT_URL=mqtt://helios:$broker@127.0.0.1:1883
CHIRPSTACK_APPLICATION_ID=$application
OPERATOR_KEY=$key
HOST=127.0.0.1
PORT=3200
EOF
fi
password() { sed -n "s#^$2=.*://[^:]*:\([^@]*\)@.*#\1#p" "/etc/helios/$1.env"; }

step database
[ "$(sql -c "select count(*) from pg_database where datname = 'helios'")" = 1 ] || sql -c 'create database helios'
if [ -z "$(sql -d helios -c "select to_regclass('trackers')")" ]; then
  sql -1 -d helios <schema.sql
  # The real tracker will be « helios-1 »: it comes first in the alphabet, and the API speaks of the first.
  sql -d helios <<'EOF'
insert into trackers (id, dev_eui, name, site_name, latitude, longitude, utc_offset_min)
values ('simulation', '70b3d57ed0000001', 'Helios (simulation)', 'ENSPY, Yaoundé', 3.8625, 11.5003, 60);
EOF
fi
sql <<EOF
revoke all on database helios from public;
grant connect on database helios to helios_app, helios_grafana;
alter role helios_app connection limit 15 password '$(password server DATABASE_URL)';
alter role helios_grafana connection limit 10 password '$(sed -n 's/^HELIOS_DB_PASSWORD=//p' /etc/helios/grafana.env)';
EOF

step broker
install -m 644 deploy/mosquitto.conf /etc/mosquitto/conf.d/helios.conf
printf 'helios:%s\ndemo:%s\n' "$(password server MQTT_URL)" "$(password demo MQTT_URL)" >/etc/mosquitto/helios.passwd.new
mosquitto_passwd -U /etc/mosquitto/helios.passwd.new
chown mosquitto: /etc/mosquitto/helios.passwd.new
mv /etc/mosquitto/helios.passwd.new /etc/mosquitto/helios.passwd

step services
umask 022
for unit in deploy/systemd/*.service deploy/systemd/*.timer; do install -m 644 "$unit" /etc/systemd/system/; done
for service in mosquitto grafana-server; do
  install -d "/etc/systemd/system/$service.service.d"
  sed "s/@ADDRESS@/$address/g" "deploy/systemd/$service.conf" >"/etc/systemd/system/$service.service.d/helios.conf"
done
install -d /etc/grafana/helios
install -m 644 grafana/dashboards/*.json /etc/grafana/helios/
install -m 644 grafana/provisioning/datasources/helios.yaml /etc/grafana/provisioning/datasources/helios.yaml
install -m 644 grafana/provisioning/dashboards/helios.yaml /etc/grafana/provisioning/dashboards/helios.yaml
systemctl daemon-reload
systemctl enable -q mosquitto grafana-server helios-server
systemctl restart mosquitto grafana-server

healthy() {
  for _ in $(seq 20); do
    curl -fs -o /dev/null http://127.0.0.1:3200/v1/health && return 0
    sleep 1
  done
  return 1
}
[ ! -f /opt/helios/helios-server.cjs ] || cp /opt/helios/helios-server.cjs /opt/helios/helios-server.previous
install -m 644 helios-server.cjs fake-tracker.cjs /opt/helios/
systemctl restart helios-server
if ! healthy; then
  journalctl -u helios-server -n 20 --no-pager >&2
  [ ! -f /opt/helios/helios-server.previous ] || { cp /opt/helios/helios-server.previous /opt/helios/helios-server.cjs; systemctl restart helios-server; }
  echo "the new version does not answer: the previous one, if any, is back" >&2
  exit 1
fi
# It plays the tracker « simulation », as long as the database has it.
if [ "$(sql -d helios -c "select count(*) from trackers where id = 'simulation'")" = 1 ]; then
  systemctl enable -q helios-demo
  systemctl restart helios-demo
else
  systemctl disable -q --now helios-demo
fi

step backup
install -d -o postgres -m 700 /var/backups/helios
systemctl enable -q --now helios-backup.timer

step certificate
[ -x /opt/helios/certbot/bin/certbot ] || { python3 -m venv /opt/helios/certbot && /opt/helios/certbot/bin/pip install -q 'certbot>=5.4'; }
if [ ! -d /etc/helios/letsencrypt/live/helios ]; then
  # The proof is read over http, on the site that already answers at this address: a file is put there for a few seconds.
  webroot=$(nginx -T 2>/dev/null | awk -v name="$address;" '$1=="server"{root="";mine=0} $1=="root"&&!root{root=$2} $1=="server_name"{mine=($2==name)} mine&&root{sub(/;$/,"",root); print root; exit}')
  /opt/helios/certbot/bin/certbot certonly -n --config-dir /etc/helios/letsencrypt --work-dir /var/lib/helios-cert --logs-dir /var/log/helios-cert \
    --agree-tos --register-unsafely-without-email --cert-name helios --preferred-profile shortlived --ip-address "$address" \
    --webroot -w "${webroot:?no http site answers at this address}" \
    --deploy-hook 'systemctl reload nginx'
fi
systemctl enable -q --now helios-cert.timer

step nginx
sed "s/@ADDRESS@/$address/g" deploy/nginx.conf >/etc/nginx/sites-available/helios
ln -sf ../sites-available/helios /etc/nginx/sites-enabled/helios
if ! report=$(nginx -t 2>&1); then
  echo "$report" >&2
  rm /etc/nginx/sites-enabled/helios
  exit 1
fi
systemctl reload nginx
echo "Helios: https://$address/v1/health"
