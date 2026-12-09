# oOpenAnswers

A lightweight Tampermonkey userscript that automatically parses questions on **Microsoft Forms** and **Google Forms**, queries the **Groq API**, and displays subtle inline hints along with keyboard shortcuts for quick toggling and auto-filling.

## Features

- **Multi-Platform Support:** Works seamlessly across `forms.cloud.microsoft`, `forms.office.com`, `forms.microsoft.com`, and `docs.google.com/forms`.
- **All Question Types:** Supports single-choice (radio buttons), multiple-choice (checkboxes), and open-ended text/paragraph inputs.
- **Unobtrusive UI:** Appends a subtle dot (`●`) next to correct choice options and a low-opacity inline hint next to open-ended questions (`user-select: none` and `pointer-events: none`).
- **Dynamic Form Detection:** Uses a `MutationObserver` to detect multi-page forms and dynamically loaded questions without duplicate API calls.
- **Framework-Safe Auto-Fill:** Uses native HTML input/textarea value setters and dispatches synthetic `input`/`change` events so React (MS Forms) and Google Forms properly register filled values.

## Installation

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. *(Chromium / Manifest V3 users)* Open `chrome://extensions`, click **Details** on Tampermonkey, and enable **Allow User Scripts**.
3. Create a new userscript in Tampermonkey and paste the contents of `oOpenAnswers.user.js`.
4. Generate a free API key at [console.groq.com](https://console.groq.com/keys).
5. Replace `YOUR_GROQ_API_KEY_HERE` in the configuration section with your key and press `Ctrl + S` to save.

## Configuration

Edit the constants at the top of `oOpenAnswers.user.js` to customize behavior:

```javascript
const GROQ_API_KEY = 'YOUR_GROQ_API_KEY_HERE';
const MODEL = 'openai/gpt-oss-120b'; // Groq model ID
const HINT_OPACITY = '0.45';         // Hint opacity (0.0 to 1.0)
const HIDE_KEY = 'g';                // Alt + G to toggle visibility
const PASTE_KEY = 'q';               // Alt + Q to auto-fill active question
