# insight

Automatic marking of the printed maths worksheet (Addition, Subtraction,
Multiplication, Division) and entry of the skill results into a Google Form.

## How it works

1. Scan papers with the Google Drive app: front, back, front, back, … (10 papers in each PDF).
2. A Google Apps Script splits each PDF into one 2-page PDF for each student.
3. Claude Haiku 5.5 reads the header, the printed numbers, the handwritten answers and the
   teacher's marks. It does not grade.
4. The script calculates each result in code and compares:
   - all answers in a skill correct → `PASS`
   - one decided wrong or blank answer → `FAIL`
   - unclear handwriting, a missing question, or a teacher mark that disagrees with the calculation → `CHECK`
5. Results go to a Google Sheet. Rows with all form values decided are submitted to the
   Google Form automatically. Other rows wait for a person in the sheet.

Cost: approximately $0.001 for each paper in API usage (about $1 for 1000 papers).
Google Drive, Sheets, Forms and Apps Script are free.

## Files

| Path | Content |
|---|---|
| `apps-script/Config.gs` | Worksheet template, form titles and options, settings |
| `apps-script/Evaluate.gs` | Arithmetic and pass/fail rules (pure logic, tested in Node) |
| `apps-script/Reader.gs` | Claude API request, JSON schema, PDF splitting |
| `apps-script/Sheet.gs` | Results and Questions tabs |
| `apps-script/FormSubmit.gs` | Google Form submission |
| `apps-script/Main.gs` | Menu, trigger, main loop |
| `docs/SETUP.md` | Setup, scanning and review guide |
| `tests/` | Node tests for the evaluation logic |

## Tests

```sh
node --test tests/*.test.js
```
