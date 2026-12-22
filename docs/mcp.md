# Assistants (MCP)

The app is also a [Model Context Protocol](https://modelcontextprotocol.io) server. An assistant connected to it can
create an address for a site, wait for the verification code and read the mail, without a browser extension or a script.

## Connect

1. Create an API key under **API keys**. Restrict it if you can: a read-only key can only read, and a key limited to a
   domain or to some addresses sees nothing else.
2. **Claude Code**: install the [plugin](../plugin/README.md) of this repository. It asks for the address and the key:

   ```
   /plugin marketplace add PierreEbele/throwaway-mail
   /plugin install throwaway-mail@throwaway-mail
   ```

   **Claude (web and apps)**: add a custom connector with the URL `https://mail-app.example.com/v1/mcp`, sign-in method
   _API key_, header _Authorization: Bearer_.

   **Other assistants**: add a remote (HTTP) server:

```json
{
  "mcpServers": {
    "throwaway-mail": {
      "type": "http",
      "url": "https://mail-app.example.com/v1/mcp",
      "headers": { "Authorization": "Bearer tm_…" }
    }
  }
}
```

The exact place and format depend on the assistant; it must support remote servers with a custom header. There is
nothing to set on the server.

## Tools

| Tool             | What it does                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `create_address` | New address for a site (`site_name`, `site_url`, `category`, `domain`, `expires_in_days`) |
| `wait_for_code`  | Newest code or confirmation link of an address, waiting up to 50 seconds for one          |
| `list_addresses` | Your addresses, optionally filtered by a search                                           |
| `list_messages`  | Mail of one address                                                                       |
| `search_mail`    | Search in all your mail (not available to keys restricted to some addresses or domains)   |
| `read_message`   | Text, codes and links of one mail                                                         |

There is no tool to delete, send or share anything, or to change settings.

## Before you connect one

- The assistant reads your mail, verification codes included, and what it reads goes to the service that runs it.
- Mail is written by strangers and may contain text aimed at the assistant. The server tells it to treat mail as data,
  but that is no guarantee: prefer a restricted key, and look at what it does.
- Revoking the key under **API keys** disconnects the assistant at once.

## Protocol

Streamable HTTP transport on `POST /v1/mcp`, stateless: no session, no server-sent stream (`GET` answers 405). Protocol
versions 2024-11-05 to 2025-11-25. Every tool goes through the REST API with the same key, so its rate limits apply; each
tool call counts as two requests.
