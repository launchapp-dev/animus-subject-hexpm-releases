# animus-subject-hexpm-releases

Hex.pm package release subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-hexpm-releases --signature-policy strict
```

## Configuration

Required environment:

- `HEXPM_PACKAGE`

Optional environment:

- `HEXPM_API_URL` defaults to `https://hex.pm/api`.
- `HEXPM_VERSION` filters a specific release version locally.
- `HEXPM_QUERY` applies a local text query to list calls.
- `HEXPM_LIMIT` caps list calls between 1 and 500 releases.

## Subject Kind

This plugin serves `hexpm.release` subjects. Subject ids are shaped as:

```text
hexpm.release:ecto:3.13.5
```

The plugin lists and reads Hex.pm package releases. Release timestamps,
retirement state, docs links, checksums, download counts, requirements,
publisher metadata, build tools, licenses, maintainers, and package links are
preserved in `custom`.
