# Product

<!-- impeccable:product-schema 1 -->

Facts below come from the project brief. Items marked *(inferred)* were not
stated explicitly and should be confirmed.

## Platform

web

## Stack

Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui, Lucide, React Hook
Form, Zod, React Query. Backend on AWS (EventBridge, Lambda, DynamoDB, SNS,
API Gateway, Amplify Hosting), CDK in TypeScript, Gemini for the assistant.

## Users

Passengers in India travelling on two connecting trains, especially in the
winter fog season, who need to know early whether they'll make the change.
*(inferred)* They check on a phone while travelling, often at night or dawn,
and plan on a laptop.

## Product Purpose

Monitor both legs of a journey, estimate connection feasibility despite patchy
updates and variable platform transfers, and send an actionable alert at the
right time.

## Positioning

An uncertainty-aware alert decision engine: it reasons about data freshness,
arrival ranges and platform-to-platform walking routes, and alerts on risk
transitions rather than raw delay updates.

## Capabilities and Constraints

- Deterministic risk engine is the source of truth; the LLM may only explain it.
- Never present simulated railway data as live. No scraping of unauthorised sources.
- No RAG or custom ML in the MVP. No invented probabilities.
- SMS only with explicit consent; confirm before billable AWS resources.
- Default region ap-south-1.

## Brand Commitments

Name: Fog Mode. Tagline: "Never miss a connection because of uncertainty."

## Evidence on Hand

No real railway data, testimonials or metrics. All train data is simulated.

## Product Principles

1. Communicate uncertainty instead of false certainty.
2. Alert on meaningful change, early enough to act.
3. Keep the deterministic engine authoritative.
4. Be honest about demo data.

## Accessibility & Inclusion

*(inferred)* Step-free routing for travellers with luggage, wheelchairs or
older companions; WCAG AA contrast; state never conveyed by colour alone.
