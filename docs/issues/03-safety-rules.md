# Block unsafe addresses and actions

Labels: security

**Goal:** a hostile page or goal cannot reach internal services or cause real-world effects.

- [ ] Allow only `http` and `https`
- [ ] Local proxy for all browser traffic: look the name up, refuse private, loopback and link-local addresses, connect to the address that was checked
- [ ] Tests for redirects, page resources, WebSockets and loopback not bypassing the proxy
- [ ] Disable direct WebRTC traffic
- [ ] Refuse typing into password and payment fields
- [ ] Refuse page navigations that are not GET

**Done when:** each rule has a test that fails without it.
