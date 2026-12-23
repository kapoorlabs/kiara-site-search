---
title: Getting Started
category: onboarding
tags: setup, installation
---

# Getting Started

Installation takes a single command. Install the package, point the indexer at
your docs directory, and ship the generated JSON bundle next to your site.

## Setup

Run the indexer once per build. It walks your Markdown and HTML files and
emits a static search index with no server and no tracking.

## Configuration

Filters let visitors narrow results by category, version or any other front
matter field you declare.

## Troubleshooting

If the indexer reports an error, check that the docs directory exists and
contains at least one Markdown or HTML file. A failed build usually means a
typo in a flag — see the [CLI Reference](cli.md) for the full list. Payment
questions belong in the [Payments Guide](payments.md).