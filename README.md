# TDCC Bot
Discord bot for TDCC Rob Run wipes.

## Railway
Set environment variables:
- DISCORD_TOKEN
- DISCORD_CLIENT_ID
- DISCORD_GUILD_ID
- LEADER_ROLE_NAME (default Líder)
- OFFICER_ROLE_NAME (default Officer)

Attach a persistent Railway volume at `/app/data`.

The bot registers its slash commands on startup. Only users with the configured leader role can start a wipe. Wipes have a hard capacity of 50; overflow goes to an automatic waitlist.
