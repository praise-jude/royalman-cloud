#!/bin/sh
# Runs once, on the first start of an empty pg_data volume.
# The dashboard gets its own role and database; pg_read_all_stats lets it show sizes/connections (read-only).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<SQL
CREATE ROLE dashboard LOGIN PASSWORD '${DASHBOARD_DB_PASSWORD}';
CREATE DATABASE dashboard OWNER dashboard;
GRANT pg_read_all_stats TO dashboard;
SQL
