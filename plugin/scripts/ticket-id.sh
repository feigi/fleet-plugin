# shellcheck shell=sh
# The ticket id, stated once for the shell scripts: `<n>`, a GitHub issue number
# without a leading zero, or `L<n>`, a local ticket. ticket-id.mjs states the
# same grammar for the node scripts. Sourced, never run.

# Is $1 a GitHub issue number?
is_issue_number() {
  case $1 in '' | 0* | *[!0-9]*) return 1 ;; esac
}

# Is $1 a local ticket id?
is_local_ticket() {
  case $1 in
    L*) is_issue_number "${1#L}" ;;
    *) return 1 ;;
  esac
}
