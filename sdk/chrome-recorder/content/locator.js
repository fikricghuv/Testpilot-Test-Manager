(() => {
  if (window.__testpilotLocatorLoaded) return;
  window.__testpilotLocatorLoaded = true;

  const ROLES_WITH_NAME_FROM_CONTENT = new Set([
    "button",
    "link",
    "heading",
    "checkbox",
    "radio",
    "tab",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "switch",
    "treeitem",
    "cell",
    "columnheader",
    "rowheader",
    "gridcell",
    "tooltip",
  ]);

  function escapeSingleQuotes(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function isRecorderUi(node) {
    return Boolean(node?.closest?.("[data-testpilot-ui='1'], #testpilot-recorder-root"));
  }

  function isStableId(id) {
    if (!id || !/^[a-zA-Z][\w-]*$/.test(id)) return false;
    // Skip React useId (:r0:) or long random hashes/UUIDs
    if (/^:r[0-9a-z]+:$/i.test(id)) return false;
    if (/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return false;
    if (/\d{6,}/.test(id)) return false;
    return true;
  }

  function queryElements(root = document) {
    return Array.from(root.querySelectorAll("*")).filter((node) => !isRecorderUi(node));
  }

  function isUnique(selector, root = document) {
    try {
      const matches = Array.from(root.querySelectorAll(selector)).filter((n) => !isRecorderUi(n));
      return matches.length === 1;
    } catch {
      return false;
    }
  }

  function getAccessibleName(el, includeContent = true) {
    const ariaLabel = cleanText(el.getAttribute("aria-label"));
    if (ariaLabel) return ariaLabel;

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => cleanText(document.getElementById(id)?.textContent))
        .filter(Boolean)
        .join(" ");
      if (text) return text;
    }

    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      const labelText = cleanText(label?.textContent);
      if (labelText) return labelText;
    }

    const parentLabel = el.closest("label");
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true);
      clone.querySelectorAll("input, select, textarea").forEach((n) => n.remove());
      const text = cleanText(clone.textContent);
      if (text) return text;
    }

    const title = cleanText(el.getAttribute("title"));
    if (title) return title;

    if (!includeContent) return "";
    return cleanText(el.innerText || el.textContent);
  }

  function inferRole(el) {
    const explicit = cleanText(el.getAttribute("role")).toLowerCase();
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "tr") return "row";
    if (tag === "li") return "listitem";
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (["button", "submit", "reset"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (["text", "email", "password", "search", "tel", "url", "number"].includes(type)) return "textbox";
    }
    if (/^h[1-6]$/.test(tag)) return "heading";
    return null;
  }

  function getTestId(el) {
    return (
      cleanText(el.getAttribute("data-testid")) ||
      cleanText(el.getAttribute("data-test-id")) ||
      cleanText(el.getAttribute("data-pw")) ||
      ""
    );
  }

  function countByPredicate(predicate, root = document) {
    let count = 0;
    for (const node of queryElements(root)) {
      if (predicate(node)) {
        count += 1;
        if (count > 1) return count;
      }
    }
    return count;
  }

  function countElementsMatchingText(text, root = document) {
    const needle = cleanText(text);
    if (!needle) return 0;
    return countByPredicate((node) => {
      if (node.children.length === 0) {
        return cleanText(node.textContent).includes(needle);
      }
      // Match Playwright's text engine: only count non-leaf elements if a direct text node contains the needle
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && cleanText(child.textContent).includes(needle)) {
          return true;
        }
      }
      return false;
    }, root);
  }

  function findUniqueContainerScope(el, baseExpr, matchFn) {
    let current = el.parentElement;
    let depth = 0;
    while (current && current !== document.body && depth < 6) {
      depth += 1;

      const containerTestId = getTestId(current);
      if (
        containerTestId &&
        countByPredicate((n) => getTestId(n) === containerTestId, document) === 1 &&
        countByPredicate(matchFn, current) === 1
      ) {
        return `getByTestId('${escapeSingleQuotes(containerTestId)}').${baseExpr}`;
      }

      if (isStableId(current.id) && isUnique(`#${CSS.escape(current.id)}`) && countByPredicate(matchFn, current) === 1) {
        return `locator('#${escapeSingleQuotes(current.id)}').${baseExpr}`;
      }

      const containerRole = inferRole(current);
      if (containerRole && ["row", "listitem", "dialog", "region", "article", "form"].includes(containerRole)) {
        // Pick a short distinguishing text inside this container (e.g., heading or first non-empty cell)
        const heading = current.querySelector("h1, h2, h3, h4, [role='heading']");
        const candidateText = cleanText(heading?.textContent || current.innerText || current.textContent);
        if (candidateText && candidateText.length > 0 && candidateText.length <= 48) {
          const matchingContainers = queryElements(document).filter(
            (n) => inferRole(n) === containerRole && cleanText(n.textContent).includes(candidateText)
          );
          if (matchingContainers.length === 1 && countByPredicate(matchFn, current) === 1) {
            return `getByRole('${containerRole}').filter({ hasText: '${escapeSingleQuotes(candidateText)}' }).${baseExpr}`;
          }
        }
      }

      current = current.parentElement;
    }
    return null;
  }

  function buildCssFallback(el) {
    if (isStableId(el.id) && isUnique(`#${CSS.escape(el.id)}`)) {
      return `#${el.id}`;
    }
    const nameAttr = el.getAttribute("name");
    if (nameAttr) {
      const sel = `${el.tagName.toLowerCase()}[name="${CSS.escape(nameAttr)}"]`;
      if (isUnique(sel)) return sel;
    }

    const parts = [];
    let current = el;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {
      let part = current.tagName.toLowerCase();
      if (isStableId(current.id) && isUnique(`#${CSS.escape(current.id)}`)) {
        part = `#${current.id}`;
        parts.unshift(part);
        break;
      }
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === current.tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
        }
      }
      parts.unshift(part);
      current = parent;
    }
    return parts.join(" > ");
  }

  function generatePlaywrightLocator(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) {
      return { expression: "locator('body')", label: "body", strategy: "fallback" };
    }

    // 1. Explicit test ID
    const testId = getTestId(el);
    if (testId) {
      const expr = `getByTestId('${escapeSingleQuotes(testId)}')`;
      const matchFn = (n) => getTestId(n) === testId;
      if (countByPredicate(matchFn) === 1) {
        return { expression: expr, label: expr, strategy: "testid" };
      }
      const scoped = findUniqueContainerScope(el, expr, matchFn);
      if (scoped) {
        return { expression: scoped, label: scoped, strategy: "testid" };
      }
    }

    // 2. Role + accessible name (WAI-ARIA nameFrom:content or explicit aria-label/labelledby/title)
    const hasExplicitAriaName =
      el.hasAttribute("aria-label") ||
      el.hasAttribute("aria-labelledby") ||
      el.hasAttribute("title");
    const role = inferRole(el);
    const accName = getAccessibleName(el, true);
    if (
      role &&
      accName &&
      accName.length <= 60 &&
      (hasExplicitAriaName || ROLES_WITH_NAME_FROM_CONTENT.has(role))
    ) {
      const expr = `getByRole('${role}', { name: '${escapeSingleQuotes(accName)}' })`;
      const matchFn = (n) => {
        if (inferRole(n) !== role) return false;
        const nExplicit =
          n.hasAttribute("aria-label") ||
          n.hasAttribute("aria-labelledby") ||
          n.hasAttribute("title");
        const nName = getAccessibleName(n, nExplicit || ROLES_WITH_NAME_FROM_CONTENT.has(role));
        return nName.toLowerCase().includes(accName.toLowerCase());
      };
      if (countByPredicate(matchFn) === 1) {
        return { expression: expr, label: expr, strategy: "role" };
      }
      const scoped = findUniqueContainerScope(el, expr, matchFn);
      if (scoped) {
        return { expression: scoped, label: scoped, strategy: "role" };
      }
    }

    // 3. Label & Placeholder for form controls
    const tag = el.tagName.toLowerCase();
    if (["input", "textarea", "select"].includes(tag)) {
      const labelName = getAccessibleName(el, false);
      if (labelName && labelName.length <= 60) {
        const expr = `getByLabel('${escapeSingleQuotes(labelName)}')`;
        const matchFn = (n) =>
          ["input", "textarea", "select"].includes(n.tagName.toLowerCase()) &&
          getAccessibleName(n, false).toLowerCase().includes(labelName.toLowerCase());
        if (countByPredicate(matchFn) === 1) {
          return { expression: expr, label: expr, strategy: "label" };
        }
        const scoped = findUniqueContainerScope(el, expr, matchFn);
        if (scoped) {
          return { expression: scoped, label: scoped, strategy: "label" };
        }
      }

      const placeholder = cleanText(el.getAttribute("placeholder"));
      if (placeholder) {
        const expr = `getByPlaceholder('${escapeSingleQuotes(placeholder)}')`;
        const matchFn = (n) => cleanText(n.getAttribute("placeholder")) === placeholder;
        if (countByPredicate(matchFn) === 1) {
          return { expression: expr, label: expr, strategy: "placeholder" };
        }
        const scoped = findUniqueContainerScope(el, expr, matchFn);
        if (scoped) {
          return { expression: scoped, label: scoped, strategy: "placeholder" };
        }
      }
    }

    // 4. Alt text for images/areas
    if (tag === "img" || tag === "area") {
      const alt = cleanText(el.getAttribute("alt"));
      if (alt && alt.length <= 60) {
        const expr = `getByAltText('${escapeSingleQuotes(alt)}')`;
        if (countByPredicate((n) => cleanText(n.getAttribute("alt")) === alt) === 1) {
          return { expression: expr, label: expr, strategy: "alt" };
        }
      }
    }

    // 5. Title attribute
    const titleAttr = cleanText(el.getAttribute("title"));
    if (titleAttr && titleAttr.length <= 60) {
      const expr = `getByTitle('${escapeSingleQuotes(titleAttr)}')`;
      if (countByPredicate((n) => cleanText(n.getAttribute("title")) === titleAttr) === 1) {
        return { expression: expr, label: expr, strategy: "title" };
      }
    }

    // 6. Visible text (for non-interactive or leaf elements)
    const text = cleanText(el.innerText || el.textContent);
    if (text && text.length > 0 && text.length <= 48 && el.children.length === 0) {
      const matchCount = countElementsMatchingText(text);
      if (matchCount === 1) {
        const expr = `getByText('${escapeSingleQuotes(text)}')`;
        return { expression: expr, label: expr, strategy: "text" };
      }
      const css = buildCssFallback(el);
      if (css && isUnique(css)) {
        const expr = `locator('${escapeSingleQuotes(css)}')`;
        return { expression: expr, label: expr, strategy: "css" };
      }
      const expr = `getByText('${escapeSingleQuotes(text)}').first()`;
      return { expression: expr, label: expr, strategy: "text" };
    }

    // 7. CSS fallback
    const css = buildCssFallback(el);
    const expr = `locator('${escapeSingleQuotes(css)}')`;
    return { expression: expr, label: expr, strategy: "css" };
  }

  function getFramePrefix() {
    if (window === window.top) return null;
    try {
      const frameEl = window.frameElement;
      if (frameEl) {
        const testId = frameEl.getAttribute("data-testid");
        if (testId) return `iframe[data-testid="${testId}"]`;
        const name = frameEl.getAttribute("name");
        if (name) return `iframe[name="${name}"]`;
        const title = frameEl.getAttribute("title");
        if (title) return `iframe[title="${title}"]`;
        const id = frameEl.getAttribute("id");
        if (id) return `#${id}`;
      }
    } catch {
      // Cross-origin iframe: cannot read frameElement
    }
    return "iframe";
  }

  window.__testpilotLocator = {
    generatePlaywrightLocator,
    getFramePrefix,
    escapeSingleQuotes,
    cleanText
  };
})();
