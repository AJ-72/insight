# Setup guide

This guide sets up the automatic worksheet marking system. You do these steps one time.

## What you need

- A Google account. You must be an editor of the Google Form.
- An Anthropic API key with credit. $5 is sufficient for approximately 4,000 papers.
- A phone with the Google Drive app.

## 1. Get the Anthropic API key

1. Go to <https://console.anthropic.com>.
2. Make an account and sign in.
3. Open **Billing**. Add $5 credit.
4. Open **API keys**. Click **Create key**.
5. Copy the key. Keep it secret. Do not send it to other persons.

## 2. Make the Google Drive folders

1. In Google Drive, make three folders: `To mark`, `Marked`, `Problems`.
2. Open each folder. Copy the folder ID from the address bar. The ID is the text after `/folders/`.

   Example: `https://drive.google.com/drive/folders/1AbCdEf...` → the ID is `1AbCdEf...`

## 3. Get the Google Form ID

1. Open the form in edit mode.
2. Copy the form ID from the address bar. The ID is the text between `/d/` and `/edit`.

## 4. Make the results sheet and the script

1. Make a new Google Sheet. Name it `Marking results`.
2. Click **Extensions → Apps Script**.
3. Click **Project Settings** (gear icon). Select **Show "appsscript.json" manifest file in editor**.
4. Go back to **Editor**. For each file in the `apps-script/` folder of this repository, do these steps:
   1. Click **+ → Script**. Type the file name without `.gs` (for example `Config`).
   2. Delete the default text. Paste the full content of the file.
5. Open `appsscript.json`. Replace its content with the content of `apps-script/appsscript.json`.
6. Delete the default file `Code.gs`.
7. Click **Save**.

## 5. Add the settings

1. Click **Project Settings**.
2. Under **Script properties**, add these 5 properties:

| Property | Value |
|---|---|
| `ANTHROPIC_API_KEY` | the key from step 1 |
| `INBOX_FOLDER_ID` | ID of the `To mark` folder |
| `DONE_FOLDER_ID` | ID of the `Marked` folder |
| `PROBLEM_FOLDER_ID` | ID of the `Problems` folder |
| `FORM_ID` | the form ID from step 3 |

3. Click **Save script properties**.

## 6. Give permission and do a test

1. Go back to the Google Sheet. Reload the page.
2. A new menu **Marking** comes into view.
3. Scan 2 or 3 papers (see "How to scan" below). Put the PDF in `To mark`.
4. Click **Marking → Process new scans now**.
5. Google asks for permission. Click **Allow**.
6. Click the menu item again if the first click only asked for permission.
7. Examine the **Results** and **Questions** tabs. Compare them with the papers.
8. Examine the Google Form responses. Each `READY` paper is submitted.

**Important:** Before you use a real form, I recommend a test with a copy of the form.
Use **File → Make a copy** on the form, and put the copy's ID in `FORM_ID`.
When the results are good, change `FORM_ID` to the real form.

## 7. Start automatic processing

1. Click **Marking → Start automatic processing (every 10 minutes)**.
2. The script now examines the `To mark` folder each 10 minutes.
3. To stop, click **Marking → Stop automatic processing**.

---

## How to scan

1. Open the Google Drive app. Tap **+ → Scan**.
2. Scan in this sequence: front of paper 1, back of paper 1, front of paper 2, back of paper 2.
3. Scan 10 papers (20 pages) in each PDF.
4. Tap **Save**. Select the `To mark` folder.

Rules for good scans:

- Put the paper on a dark, flat surface.
- Use daylight or a bright lamp. Do not let your phone make a shadow on the paper.
- Keep the full page inside the frame.
- Do not skip a page. If a PDF has an odd number of pages, the script moves it to `Problems`.
- If one page is in the wrong position, the script marks all papers in that PDF for review.

## How to review

1. Open the **Results** tab. Filter the **Status** column to `REVIEW`.
2. Read the **Flags (need review)** column. It tells you what to examine.
3. Open the paper with the link in **Source file**. The **Pages** column gives the page numbers.
4. The **Questions** tab shows each question, the answer that the system read, and the reason for each flag.
5. Correct the cells in the Results row:
   - A skill cell must be `PASS` or `FAIL`. `CHECK` means "not decided".
   - **Class (form)** must be the exact form option, for example `6 G`.
6. Select the **Approve** checkbox.
7. Click **Marking → Submit approved rows**.

## Status values

| Status | Meaning |
|---|---|
| `PENDING` | The script did not finish the PDF yet. |
| `READY` | All form values are decided. The script submits the row automatically. |
| `REVIEW` | A person must examine the row. |
| `SUBMITTED` | The row is in the Google Form. Do not submit it again. |

## Limits

- A free Google account can run scripts for 90 minutes each day.
  The script reads approximately 5 papers each 30 seconds. Thus, 1000 papers take approximately 100 minutes, over 2 days.
- The API key's first usage tier allows a small number of requests each minute. The script waits and continues on the next run if the API is busy.
