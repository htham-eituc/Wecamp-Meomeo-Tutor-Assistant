# Mathematical messaging and AI Reply Assistant

Students and tutors can insert inline or block formulas using **Formula** in the existing composer. The dialog accepts LaTeX, previews it live, and supports editing, changing display mode, and deletion by clicking an existing formula. Formula-only messages can be sent. Existing text, rich formatting, image uploads, retry behavior, and delivery remain supported.

For faster entry, type `$x^2$` directly for inline math or `$$x^2$$` in a paragraph on its own for block math. Invalid LaTeX remains editable text. Ctrl/Cmd+Shift+M opens the formula dialog and can prefill selected text. AI Reply sits beside the student bubble and is revealed on hover or keyboard focus, with a visible fallback for touch devices. The educational prompt explicitly requests structured LaTeX math segments and stacked fractions such as `\\frac{7}{8}` rather than slash-form text.

Tutors can select **AI Reply** on a student message, including a message from a former conversation member. They choose Hint, Solution, or Explanation; Brief, Standard, or Detailed; and optional style instructions. Generation returns a preview. Regenerate replaces only that preview. Insertion checks the current composer draft and requires confirmation before replacing existing content. Cancelling replacement preserves the preview and draft. Attached photos remain attached. The inserted response is editable, and the teacher must explicitly send it.

## Setup

Run `npm install` from the repository root. In the backend environment, set:

```dotenv
AI_REPLY_PROVIDER=gemini
GEMINI_API_KEY=your-server-side-key
GEMINI_MODEL=your-enabled-multimodal-model
AI_REPLY_TIMEOUT_MS=120000
SUPABASE_SERVICE_ROLE_KEY=your-existing-storage-service-key
```

Choose a Gemini model available to your project that supports image input and JSON Schema output. The model is intentionally an explicit configuration value rather than a hard-coded model that can expire. The storage key is needed for image questions, as for existing private chat uploads. AI configuration is optional: missing configuration returns a friendly 503 from the generation endpoint while ordinary messaging continues to work. No credentials are exposed through `VITE_` configuration.

## Architecture and storage

The existing `messages.body` text column stores one of three compatible formats:

| Format | Representation |
| --- | --- |
| Plain text | Original plain string |
| Existing rich text | `meomeo-rich-v1:` plus sanitized HTML |
| Messages containing formulas | `meomeo-doc-v1:` plus validated Tiptap JSON |

LaTeX is stored only in `inlineMath` / `blockMath` node attributes, never as rendered HTML or images. Rich text remains structured alongside formulas. The new shared `@wecamp/messaging` workspace package validates document structure, links, formatting, LaTeX and AI output on both sides of the API. Step headings convert to bold paragraphs so they remain compatible with the existing editor configuration.

`POST /api/chat/ai-reply` accepts only `conversationId`, `messageId`, `strategy`, `detail`, and `instructions`. It retrieves the original question, earlier messages, and private attachments server-side. It never accepts client-supplied history, image URLs, or provider credentials, and never invokes message delivery. Existing HTTP and socket send paths independently validate formula documents before persistence.

The provider-neutral `EducationalContext` contains ordered messages, roles, normalized text/LaTeX, and original image bytes with provenance. A future OCR stage can extend this representation with derived text and provenance without changing the editor or delivery service. `ReplyProvider` is the adapter boundary; Gemini is the supplied implementation, selected by `AI_REPLY_PROVIDER`, and can also be injected in tests or extended with another adapter.

The Gemini adapter uses the REST API, avoiding a separate AI SDK dependency. Shared educational instructions define language matching, ambiguity/clarification behavior and handling of untrusted student content. Strategy-specific instructions constrain the response. JSON Schema is sent to Gemini; its output is independently validated before conversion to Tiptap content.

Gemini receives a simplified copy of the schema without nested `maxItems`/`maxLength` limits, which otherwise exceed its constrained-decoding state limit. The full schema bounds are still enforced by server-side validation. A live synthetic hint request with `gemini-3.5-flash-lite` successfully returned a validated reply after this fix. Model availability was checked through the configured project's models API; an unavailable model now has a specific error message.

The ordered reply schema is:

```json
{
  "blocks": [
    { "type": "step", "content": [{ "type": "text", "value": "Step 1" }] },
    { "type": "paragraph", "content": [
      { "type": "text", "value": "Consider " },
      { "type": "math", "value": "x^2" }
    ] },
    { "type": "math", "content": [{ "type": "math", "value": "x^2=4" }] },
    { "type": "clarification", "content": [{ "type": "text", "value": "Could you share the missing condition?" }] }
  ]
}
```

A block has type `paragraph`, `step`, `math`, or `clarification`. Text and inline math segments retain their order. A `math` block contains exactly one math segment. The schema permits up to 40 blocks, 30 segments per block, and 2000 characters per segment; the converted document also has a 30000-character serialized limit and a 600-node limit.

## Security and reliability

- Generation requires a verified chat identity, database tutor role, active conversation membership, and a student-authored question belonging to that conversation. Membership is checked again before returning generated content. Historical sender roles are included in message DTOs for accurate UI eligibility.
- A generation request defaults to a 120-second deadline across database reads, downloads, generation and the final membership check, configurable with `AI_REPLY_TIMEOUT_MS` (1000–180000). Closing the assistant aborts the browser request and cancels server work. The request deadline also bounds adapters that fail to honor cancellation. The dialog reuses the Meodesk logo animation while generating, and timeout, cancellation, upstream quota, and provider configuration errors have distinct messages.
- Context includes at most ten earlier messages, at most 24000 text characters in total, and at most three original images / 10 MiB combined. The selected question has priority and is never silently truncated; questions over 12000 characters are rejected. Each image must be an attached, undeleted JPEG, PNG or WebP of at most 5 MiB; metadata, byte count and file signatures are checked. Storage download failures stop generation rather than silently omitting the question image.
- A process-local limiter allows five generation attempts per tutor per minute, one in-flight request per tutor, and eight in-flight requests across the process. Rejected limits return HTTP 429 and `Retry-After: 60`.
- Student text and images remain untrusted data, separated from the system policy. No model tools, URL fetching, actions or message sending are enabled. The model sees only bounded conversation context and original image data; storage credentials and AI keys stay server-side.
- The browser renders AI text through React and document allowlists; it never interprets generated text as HTML. KaTeX runs with trust disabled, bounded expansion and size, and a patched version. External-resource, HTML and custom macro commands are rejected. Malformed or oversized structured output, unsafe links, unknown nodes and invalid formulas are rejected.
- Upstream errors, blocked/incomplete responses, invalid JSON, oversized responses and cancellation produce safe API errors without leaking provider details. Generation failures do not alter drafts or interfere with normal messaging.
- Temporary Gemini HTTP failures (408, 500, 502, 503, 504) and network fetch failures retry up to three times after the initial attempt, waiting 1, 2 and 4 seconds. All four attempts share the existing generation deadline; cancellation stops backoff and further attempts. Quota, authentication, configuration and invalid generated-content failures are not retried. The loading indicator remains visible throughout retries.

## Changed files

| Area | Files |
| --- | --- |
| Shared contracts and validators | `shared/messaging/package.json`, `index.js`, `index.d.ts` |
| Math editor and rendering | `frontend/src/features/messaging/composer.tsx`, `formula-dialog.tsx`, `message-content.tsx`, `rich-message.ts`, `message-bubble.tsx`, `messaging.css` |
| AI interface and API client | `frontend/src/features/messaging/ai-reply-dialog.tsx`, `thread.tsx`, `messaging-service.ts`, `api-messaging-service.ts`, `types.ts` |
| Backend | `backend/src/services/ai-reply-provider.ts`, `ai-reply-service.ts`, `chat-service.ts`, `backend/src/routes/chat-routes.ts`, `backend/.env.example` |
| Tests | `backend/src/tests/ai-reply.test.ts`, `ai-reply-http.test.ts`, `chat-db.test.ts`; `frontend/tests/ai-reply.test.tsx`, `ai-reply-authorization.test.tsx`, `api-messaging.test.tsx` |
| Dependencies and documentation | Root `package.json` / `package-lock.json`, frontend/backend `package.json`, this document |

## Verification and limitations

Automated coverage includes text-only, formula-only, image-only and mixed questions; all strategies; original-image transport; context limits; malformed/unsafe output; document round trips; formula insert/edit/delete and display-mode changes; preview/regeneration; replacement confirmation/cancellation; editable inserted drafts; explicit sending; authorization at the service and HTTP boundaries; cancellation, timeout and rate limits. Gemini and storage are mocked in these tests. Live Gemini smoke checks with a synthetic math question were attempted during the loading/timeout follow-up, but encountered network/provider failures; successful real-model generation remains unverified. The opt-in transactional database smoke test now also covers formula persistence and retry deduplication; it requires `CHAT_DB_TEST=1` and a configured test database.

The production build and lint checks pass. Focused verification passed 48 frontend tests across six files and 17 backend tests, with the opt-in database smoke test skipped. Commands (run from their respective workspaces):

```text
npx vitest run --config vitest.config.ts tests/ai-reply.test.tsx tests/ai-reply-authorization.test.tsx tests/api-messaging.test.tsx tests/rich-message.test.tsx tests/messaging-screen.test.tsx tests/chat-avatars.test.tsx
npx tsx --test src/tests/ai-reply.test.ts src/tests/ai-reply-http.test.ts src/tests/chat.test.ts src/tests/chat-db.test.ts
```

Root verification: `npm run build`, `npm run lint`, and `npx eslint shared/messaging/index.js shared/messaging/index.d.ts` pass. The full `npm test` run exposed failures in unchanged tests: the student list test expects a fuzzy match for `Linh An` that is absent, and two invitation-flow tests use a fake student row without the `access` relation expected by the current serializer. These were left outside this feature's scope.

Remaining limitations:

- The limiter is in memory; multi-instance deployments need a shared rate limiter. Database reads that cannot be cancelled may finish in the background after a timeout; generation does not write any messages.
- AI output is structurally validated, not mathematically verified. Language matching, pedagogical quality, ambiguous handwriting and vision accuracy still need real-model acceptance testing. Teacher review remains required.
- The existing database full-text index is unchanged and indexes the JSON body for formula-bearing messages; formula-aware ranking and phrase searches across separate text nodes are not added here.
- The existing frontend builds as a large application chunk. KaTeX adds fonts and bundle weight; lazy-loading the messaging route is a separate performance improvement.
- Dedicated OCR, MathLive, symbolic verification, RAG, grading, PDF processing and autonomous replies remain out of scope. There are no database migrations.

Implementation references: [Tiptap Mathematics](https://tiptap.dev/docs/editor/extensions/nodes/mathematics), [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output), [Gemini image input](https://ai.google.dev/gemini-api/docs/image-understanding), [Gemini generateContent REST API](https://ai.google.dev/api/generate-content).
