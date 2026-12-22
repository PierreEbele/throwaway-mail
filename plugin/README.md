# Throwaway Mail plugin

Connects Claude to your own [Throwaway Mail](https://github.com/PierreEbele/throwaway-mail) server: ask for a new address
for a site, then for the code it received.

> Create an address for example.com and wait for the code

## Install

You need a Throwaway Mail server 1.4.0 or later, reachable over HTTPS, and an API key from its **API keys** page. Prefer a
key limited to one domain, with an expiry.

```
/plugin marketplace add PierreEbele/throwaway-mail
/plugin install throwaway-mail@throwaway-mail
```

Two values are asked for:

- **Server address**: your server followed by `/v1/mcp`, e.g. `https://mail-app.example.com/v1/mcp`
- **API key**: `tm_…`, kept in Claude Code's credential store and sent only to that address

To change them: `/plugin`, _Installed_, _throwaway-mail_, _Configure options_.

This repository is the only place to get it. The plugin is not in Anthropic's directory, which asks for a server address
that is fixed and the same for everyone, while here each person connects to their own server.

## What it contains

- The connection to your server's MCP endpoint. No program runs on your computer, and nothing is sent to the authors of
  this plugin.
- One skill explaining how to sign up with a disposable address and wait for its code.

Tools: `create_address`, `wait_for_code`, `list_addresses`, `list_messages`, `search_mail`, `read_message`. None of them
deletes, sends or shares anything.

## Privacy

What Claude reads (addresses, mail, verification codes) becomes part of your conversation with it. Limit the key to what you
are ready to show, and revoke it on the **API keys** page to cut access at once.
