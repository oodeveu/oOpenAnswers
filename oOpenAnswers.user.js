// ==UserScript==
// @name         oOpenAnswers
// @namespace    http://tampermonkey.net/
// @version      3.4
// @description  Subtle AI-powered hints and auto-fill shortcuts for Microsoft Forms and Google Forms using Groq API
// @match        https://forms.cloud.microsoft/*
// @match        https://forms.office.com/*
// @match        https://forms.microsoft.com/*
// @match        https://docs.google.com/forms/*
// @grant        GM_xmlhttpRequest
// @connect      api.groq.com
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // === CONFIGURATION ===
    const GROQ_API_KEY = 'YOUR_GROQ_API_KEY_HERE';
    const MODEL = 'openai/gpt-oss-120b';
    const HINT_OPACITY = '0.45'; // Hint visibility (0.0 = invisible, 1.0 = fully opaque)
    const HIDE_KEY = 'g';        // Toggle visibility shortcut: Alt + G
    const PASTE_KEY = 'q';       // Auto-fill active question shortcut: Alt + Q
    // =====================

    if (!GROQ_API_KEY || GROQ_API_KEY.includes('YOUR_GROQ_API_KEY')) {
        console.error('[oOpenAnswers] ERROR: GROQ_API_KEY is not configured.');
        return;
    }

    const processedQuestions = new WeakSet();
    const questionStore = new WeakMap();
    const allHintElements = [];
    const isGoogleForms = location.hostname.includes('docs.google.com');

    let activeContainer = null;
    let isForceHidden = false;

    function askGroq(questionText, optionsList, questionType) {
        return new Promise((resolve, reject) => {
            let prompt = '';

            if (questionType === 'single') {
                prompt = `Single-choice question: "${questionText}"\nOptions:\n${optionsList.map((o, i) => `${i + 1}. ${o}`).join('\n')}\n\nReturn ONLY the single number of the correct option, with no additional text or explanation.`;
            } else if (questionType === 'multiple') {
                prompt = `Multiple-choice question (one or more options may be correct): "${questionText}"\nOptions:\n${optionsList.map((o, i) => `${i + 1}. ${o}`).join('\n')}\n\nReturn ONLY the comma-separated numbers of all correct options (e.g., 1, 3), with no additional text.`;
            } else {
                prompt = `Open-ended question: "${questionText}"\n\nProvide a very short, concise answer (maximum 1 sentence or a few words) in the same language as the question, with no introductory text.`;
            }

            const payload = {
                model: MODEL,
                messages: [
                    { role: 'system', content: 'You are a precise exam assistant. Respond as briefly and accurately as possible.' },
                    { role: 'user', content: prompt }
                ],
                temperature: 0.1,
                max_tokens: 400
            };

            if (MODEL.includes('gpt-oss')) {
                payload.reasoning_effort = 'low';
            }

            GM_xmlhttpRequest({
                method: 'POST',
                url: 'https://api.groq.com/openai/v1/chat/completions',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${GROQ_API_KEY}`
                },
                data: JSON.stringify(payload),
                onload: function (response) {
                    try {
                        const data = JSON.parse(response.responseText);
                        if (data.choices && data.choices[0]?.message?.content) {
                            resolve(data.choices[0].message.content.trim());
                        } else {
                            reject(data.error?.message || 'Empty response from API');
                        }
                    } catch (e) {
                        reject(e);
                    }
                },
                onerror: reject
            });
        });
    }

    function updateHintsVisibility() {
        for (const el of allHintElements) {
            el.style.opacity = isForceHidden ? '0' : HINT_OPACITY;
        }
    }

    function createHint(targetElement, text, isDot = false) {
        if (!targetElement) return null;
        const hint = document.createElement('span');
        hint.textContent = isDot ? ' ●' : `  [${text}]`;
        hint.style.opacity = isForceHidden ? '0' : HINT_OPACITY;
        hint.style.fontSize = isDot ? '15px' : '12px';
        hint.style.color = '#444444';
        hint.style.marginLeft = '6px';
        hint.style.userSelect = 'none';
        hint.style.pointerEvents = 'none';
        hint.style.fontWeight = '500';
        hint.style.transition = 'opacity 0.15s ease';

        targetElement.appendChild(hint);
        allHintElements.push(hint);
        return hint;
    }

    // Set input value using native prototype setters so React/Google Forms state updates properly
    function fillTextInput(inputEl, value) {
        if (!inputEl) return;
        inputEl.focus();
        const proto = inputEl.tagName === 'TEXTAREA'
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype;
        const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

        if (nativeSetter) {
            nativeSetter.call(inputEl, value);
        } else {
            inputEl.value = value;
        }

        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function applyAnswerToActiveQuestion() {
        if (!activeContainer) return;
        const record = questionStore.get(activeContainer);
        if (!record || !record.answer) return;

        const { parsed, answer } = record;

        if (parsed.type === 'open') {
            fillTextInput(parsed.textInput, answer);
        } else if (parsed.type === 'single' || parsed.type === 'multiple') {
            const indices = answer.match(/\d+/g);
            if (!indices) return;

            indices.forEach(numStr => {
                const idx = parseInt(numStr, 10) - 1;
                const clickTarget = parsed.clickTargets[idx];
                if (clickTarget) {
                    const isChecked = clickTarget.getAttribute('aria-checked') === 'true' || clickTarget.checked;
                    if (!isChecked) {
                        clickTarget.click();
                    }
                }
            });
        }
    }

    function parseGoogleQuestion(container) {
        const titleSpan = container.querySelector('.M7eMe') || container.querySelector('[role="heading"]');
        if (!titleSpan) return null;

        const questionText = titleSpan.innerText.replace(/\s*\*\s*$/, '').trim();
        if (!questionText) return null;

        const radios = Array.from(container.querySelectorAll('[role="radio"]'));
        const checkboxes = Array.from(container.querySelectorAll('[role="checkbox"]'));

        if (radios.length > 0) {
            const optionElements = radios.map(r => r.closest('label') || r.closest('.docssharedWizToggleLabeledContainer') || r.parentElement);
            const optionsText = radios.map(r => (r.getAttribute('aria-label') || r.closest('label')?.innerText || '').trim());
            return { titleEl: titleSpan, questionText, type: 'single', optionElements, optionsText, clickTargets: radios };
        }

        if (checkboxes.length > 0) {
            const optionElements = checkboxes.map(c => c.closest('label') || c.closest('.docssharedWizToggleLabeledContainer') || c.parentElement);
            const optionsText = checkboxes.map(c => (c.getAttribute('aria-label') || c.closest('label')?.innerText || '').trim());
            return { titleEl: titleSpan, questionText, type: 'multiple', optionElements, optionsText, clickTargets: checkboxes };
        }

        const textInput = container.querySelector('input[type="text"], textarea');
        if (textInput) {
            return { titleEl: titleSpan, questionText, type: 'open', optionElements: [], optionsText: [], textInput };
        }

        return null;
    }

    function parseMSQuestion(container) {
        const titleWrapper = container.querySelector('[data-automation-id="questionTitle"]');
        if (!titleWrapper) return null;

        const cleanTitleEl = titleWrapper.querySelector('.text-format-content') || titleWrapper;
        const questionText = cleanTitleEl.innerText.trim();
        if (!questionText) return null;

        const radios = Array.from(container.querySelectorAll('input[role="radio"], [role="radio"]'));
        const checkboxes = Array.from(container.querySelectorAll('input[role="checkbox"], [role="checkbox"]'));

        if (radios.length > 0 || checkboxes.length > 0) {
            const type = checkboxes.length > 0 ? 'multiple' : 'single';
            const inputs = checkboxes.length > 0 ? checkboxes : radios;

            const optionElements = inputs.map(el => {
                const choiceItem = el.closest('[data-automation-id="choiceItem"]');
                if (choiceItem) {
                    return choiceItem.querySelector('label') || choiceItem;
                }
                return el.closest('label') || el.parentElement;
            });

            const optionsText = inputs.map((el, i) => {
                const choiceItem = el.closest('[data-automation-id="choiceItem"]');
                const textSpan = choiceItem?.querySelector('.text-format-content');
                return (textSpan?.innerText || el.value || optionElements[i]?.innerText || '').trim();
            });

            return { titleEl: cleanTitleEl, questionText, type, optionElements, optionsText, clickTargets: inputs };
        }

        const textInput = container.querySelector('input[type="text"], input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), textarea');
        if (textInput) {
            return { titleEl: cleanTitleEl, questionText, type: 'open', optionElements: [], optionsText: [], textInput };
        }

        return null;
    }

    async function scanQuestions() {
        const selector = isGoogleForms
            ? 'div[role="listitem"]'
            : '[data-automation-id="questionItem"]';

        const containers = document.querySelectorAll(selector);

        for (const container of containers) {
            if (processedQuestions.has(container)) continue;

            const parsed = isGoogleForms
                ? parseGoogleQuestion(container)
                : parseMSQuestion(container);

            if (!parsed) continue;
            processedQuestions.add(container);

            try {
                const answer = await askGroq(parsed.questionText, parsed.optionsText, parsed.type);
                questionStore.set(container, { parsed, answer });

                if (parsed.type === 'single' || parsed.type === 'multiple') {
                    const indices = answer.match(/\d+/g);
                    if (indices && indices.length > 0) {
                        indices.forEach(numStr => {
                            const idx = parseInt(numStr, 10) - 1;
                            if (parsed.optionElements[idx]) {
                                createHint(parsed.optionElements[idx], '', true);
                            }
                        });
                    } else {
                        createHint(parsed.titleEl, answer, false);
                    }
                } else {
                    createHint(parsed.titleEl, answer, false);
                }
            } catch (err) {
                console.error('[oOpenAnswers] Error:', err);
            }
        }
    }

    // Track the currently focused/clicked question container
    function handleActivate(event) {
        const selector = isGoogleForms
            ? 'div[role="listitem"]'
            : '[data-automation-id="questionItem"]';
        const container = event.target.closest(selector);
        if (container) {
            activeContainer = container;
        }
    }

    document.addEventListener('mousedown', handleActivate, true);
    document.addEventListener('focusin', handleActivate, true);

    // Keyboard shortcuts handler
    document.addEventListener('keydown', function (e) {
        if (!e.altKey || e.ctrlKey || e.metaKey) return;

        const key = e.key.toLowerCase();

        // Alt + G: Toggle hint visibility
        if (key === HIDE_KEY) {
            e.preventDefault();
            e.stopPropagation();
            isForceHidden = !isForceHidden;
            updateHintsVisibility();
            return;
        }

        // Alt + Q: Auto-fill or select answer for the active question
        if (key === PASTE_KEY) {
            e.preventDefault();
            e.stopPropagation();
            applyAnswerToActiveQuestion();
        }
    }, true);

    // Observe dynamic DOM updates for multi-page or lazy-loaded forms
    const observer = new MutationObserver(() => {
        clearTimeout(window._formsScanTimer);
        window._formsScanTimer = setTimeout(scanQuestions, 1000);
    });

    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(scanQuestions, 1200);
})();
