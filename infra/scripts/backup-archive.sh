#!/bin/sh
set -eu
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
# Short-lived Tutor captures must expire even when the lesson is backed up.
# Keep the table definition and every durable account and lesson record.
pg_dump -Fc --exclude-table-data=knowledge.tutor_diagnostic_batches \
  '--exclude-table-data=knowledge.tutor_recording*' -f "$scratch/database.dump"
pg_restore --list "$scratch/database.dump" >/dev/null
tar --exclude='*.partial' -czf - -C "$scratch" database.dump -C /var/lib/knowledge sources
