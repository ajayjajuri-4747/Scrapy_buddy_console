# Scrapy Buddy V2 – UI Structure

## Shell layout

```
+------------------+------------------------------------------+
|  Logo / Product  |  Breadcrumb or title                     |
+------------------+------------------------------------------+
|                  |                                          |
|  Page Agents     |                                          |
|  Request Agents  |         Main content area                |
|  Automation      |         (list, form, or detail)           |
|  Agents          |                                          |
|  ─────────────   |                                          |
|  Execution       |                                          |
|  History         |                                          |
+------------------+------------------------------------------+
```

- **Sidebar:** Three categories + Execution history. No icons required; text is enough. Active item highlighted.
- **Main:** White or soft gray background; cards/tables with clear borders and spacing. No decorative images.

---

## Routes

| Route | Screen |
|-------|--------|
| `/page-agents` | List of Page Agents (table or cards) |
| `/page-agents/new` | Create Page Agent form |
| `/page-agents/:id` | Edit Page Agent form (+ view) |
| `/request-agents` | List of Request Agents |
| `/request-agents/new` | Create Request Agent form |
| `/request-agents/:id` | Edit Request Agent form |
| `/automation-agents` | List of Automation Agents |
| `/automation-agents/new` | Create Automation Agent form |
| `/automation-agents/:id` | Edit Automation Agent form |
| `/executions` | Execution history (filter by category / agent) |

---

## List page (per category)

- **Title:** "Page Agents" / "Request Agents" / "Automation Agents"
- **Primary button:** "Create Agent"
- **Content:** Rows (table or cards) with:
  - Name
  - Description (truncated)
  - Run at (manual / scheduled)
  - Enabled (badge)
  - Last run (optional)
  - Actions: Edit, Run, Delete
- **Style:** Clean table or card grid; soft palette; status badges (e.g. enabled = green/gray).

---

## Create / Edit Agent form (dynamic)

**Shared (all categories):**
- Name (required)
- Description
- Run at: Manual | Scheduled (if Scheduled → Schedule cron field)
- Code source: Paste inline | Upload file
  - If inline: code textarea
  - If upload: file input + show current file name + Replace / Remove
- Input mode: Without input | Saved input | Ask when triggered
  - If Saved input: file input (CSV/Excel) + Replace / Remove
  - If Ask when triggered: no file here; file chosen at run time
- Enabled (toggle/checkbox)

**Page Agents only:**
- Execution mode: Active tab | Open URL and run
- URL patterns (e.g. text or tag input, stored as JSON array)

**Request / Automation:** No execution mode or URL patterns.

**Actions:** Save, Cancel. Optional: Run (with file picker if ask_when_triggered).

---

## Run flow (dashboard)

- **Run now** button on list or detail.
- If agent has **ask_when_triggered**: open file picker (accept .csv, .xlsx, .xls) → upload → then create execution and start.
- If **saved_input** or **without_input**: create execution and start directly.
- **Page:** execution created as pending (or popup handles); extension runs it.
- **Request / Automation:** backend starts job; result in execution history.

---

## Execution history

- **List:** Columns – Time, Agent name, Category (badge), Runtime (badge), Status, Target URL (if page), Actions (View).
- **Detail:** Full log, result JSON, error message, input summary. Same professional style as rest of app.

---

## Visual guidelines

- **Colors:** Soft neutrals (e.g. #f5f5f5, #e0e0e0); one accent (e.g. blue or teal) for primary actions and links. Status: success green, error red, pending/neutral gray.
- **Typography:** Clear hierarchy (title, subtitle, body); comfortable font size and line height.
- **Spacing:** Consistent padding and margins; cards with subtle shadow or border.
- **No:** Decorative images, illustrations, or playful graphics. Keep it product-grade and business-like.
