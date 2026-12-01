# Tracked links (`?ref=`)

Every visit through one of these links shows up in Telegram as
`🎯 Tracked link: <ref>`, and every click that visitor makes carries the same tag.

Rules: lowercase, hyphens, no spaces, under 60 characters. Never put a real
person's full name or email in a ref, since it shows in browser history and
in your alerts. A first name plus company is enough.

## Always-on links

| Where                                     | Link                                                |
| ----------------------------------------- | --------------------------------------------------- |
| LinkedIn profile → Contact info → Website | `https://www.harryakbar.dev/?ref=linkedin-profile`  |
| LinkedIn → Featured section               | `https://www.harryakbar.dev/?ref=linkedin-featured` |
| GitHub profile README / bio               | `https://www.harryakbar.dev/?ref=github`            |
| Email signature                           | `https://www.harryakbar.dev/?ref=email-signature`   |
| Résumé PDF                                | `https://www.harryakbar.dev/?ref=resume`            |
| X / Twitter bio                           | `https://www.harryakbar.dev/?ref=x-bio`             |

## Posts and launches

| Where                                      | Link                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| LinkedIn post (change the topic each time) | `https://www.harryakbar.dev/posts/case-sg-transit?ref=li-post-transit` |
| Hacker News "Show HN"                      | `https://www.harryakbar.dev/transit?ref=hn`                            |
| Reddit r/singapore                         | `https://www.harryakbar.dev/transit?ref=reddit-sg`                     |
| dev.to / Medium cross-post                 | `https://www.harryakbar.dev/posts/case-sg-transit?ref=devto`           |

## Job applications and outreach

Use one ref per company, and add the person's first name when you message someone.

| Situation                             | Pattern                         | Example                                                                 |
| ------------------------------------- | ------------------------------- | ----------------------------------------------------------------------- |
| Job application form                  | `?ref=<company>-apply`          | `https://www.harryakbar.dev/?ref=grab-apply`                            |
| Message to a recruiter                | `?ref=<company>-<firstname>`    | `https://www.harryakbar.dev/?ref=shopee-sarah`                          |
| Message to a hiring manager           | `?ref=<company>-em-<firstname>` | `https://www.harryakbar.dev/?ref=gojek-em-tom`                          |
| Referral from a friend                | `?ref=<company>-referral`       | `https://www.harryakbar.dev/?ref=stripe-referral`                       |
| Case study for an engineering manager | `/posts/<slug>?ref=...`         | `https://www.harryakbar.dev/posts/case-order-amendment?ref=grab-em-tom` |

## Campaigns (optional)

For bigger pushes, add UTM tags. They show as `Campaign:` in the alert:

```
https://www.harryakbar.dev/?utm_source=linkedin&utm_medium=post&utm_campaign=job-search-2027
```
