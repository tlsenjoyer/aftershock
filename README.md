# Афтершок

Browser 3D game. Deployment target: https://aftershock.812001.xyz

## Local development

Run `npm ci`, then `npm run dev` and open the printed URL in a desktop browser with WebGL 2 and a mouse. `npm test` runs Vitest. `npm run build` type-checks and writes `dist/`.

Tower links store the block poses from the start of the earthquake and the final height in centimetres. A replay starts from rest and can finish differently.

## Deploying a new version

The site is static: Caddy on the owner's VPS serves the `dist/` built by Vite.
The deployment playbook, `aftershock.yml`, lives in the owner's Ansible
repository (`vpn-ansible`); its role README, `roles/aftershock_site/README.md`,
covers the details. The commands below assume both repositories are checked out
side by side.

1. Build:

   ```bash
   npm ci
   npm run build
   ```

2. From the `vpn-ansible` root, deploy:

   ```bash
   ansible-playbook aftershock.yml
   ```

   For a `dist/` elsewhere, add `-e aftershock_dist_dir=/absolute/path/to/dist`.
   Re-running the playbook with a new build publishes it; an unchanged build
   changes nothing.

### One-time setup

- Put the target host in the `[aftershock]` inventory group and route public
  HTTPS to the site, as described in the role README.
- Add a DNS `A` record for `aftershock.812001.xyz` pointing to that host's
  public IPv4 address. Caddy issues the TLS certificate automatically once the
  record resolves.
