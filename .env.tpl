# The home server's .env, rendered on the Mac by the homelab playbook with
# `op inject` (homelab ADR-0004). Holds only 1Password references and plain
# settings. The deploy job sets GIT_SHA itself.
COMPOSE_PROFILES=tunnel
NTA_API_KEY={{ op://Homelab/transit-tracker-proxy/NTA_API_KEY }}
INTERNAL_API_KEY={{ op://Homelab/transit-tracker-proxy/INTERNAL_API_KEY }}
TUNNEL_TOKEN={{ op://Homelab/transit-tracker-proxy/TUNNEL_TOKEN }}
