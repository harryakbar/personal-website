---
title: "Case study: Post Order Amendment at FairPrice Online"
excerpt: "A feature on Singapore's largest online grocery platform that added about S$100K a month in GMV."
coverImage: "/assets/og/case-order-amendment.png"
date: "2026-12-01T02:00:00.000Z"
author:
  name: Harry Akbar Ali Munir
  picture: "/assets/profile.jpeg"
ogImage:
  url: "/assets/og/case-order-amendment.png"
---

## Context

FairPrice Online is Singapore's largest online grocery platform. I work there as a Product Engineer on order, payments and platform features used at national scale.

## The problem

Once an order was placed, customers could not change it. Anything they forgot became a separate order, or was not bought at all.

## What I did

- Delivered **Post Order Amendment**, which lets customers change an order after placing it.
- Worked across the order flow it touches, on a React, Next.js, TypeScript and Node.js stack.

## Result

**About S$100K a month in additional GMV** from this one feature.

## Related work at FairPrice

- Cut order page load times by **~2 seconds** with prefetching and caching.
- Own Core Web Vitals monitoring for my team on Datadog, so regressions surface early.
- Built the shared component library (React, TypeScript, Storybook), and replaced Go email templates and the invoice PDF service with modular React components.

## Stack

React · Next.js · TypeScript · Redux · Node.js · Go · GCP · Datadog
