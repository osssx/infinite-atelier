import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Image } from "antd";
import { SkillSlashMenu } from "@/features/skills/skill-slash-menu";
import { activeSkillSlash, skillMentionToken } from "@/features/skills/skill-mentions";
import { useSkillStore } from "@/stores/use-skill-store";
import { isEnabledSkillInProject, type SkillCatalogEntry } from "@/features/skills/types";
import { FileText, Image as ImageIcon, Layers3, Music2, Video } from "lucide-react";

import i18n from "@/i18n";
import { canvasThemes } from "@/lib/canvas-theme";
import { anchoredMentionMenuPlacement, keepMentionOptionVisible } from "@/lib/canvas/canvas-mention-position";
import { isImeComposing, isPlainEnterKey } from "@/lib/keyboard-event";
import { useThemeStore } from "@/stores/use-theme-store";
import {canvasResourceReferenceToken,type CanvasResourceReference} from "@/lib/canvas/canvas-resource-references";

type Props = {
    value: string;
    references: CanvasResourceReference[];
    /** Identity tokens prevent a stale @ label from silently referring to a different node. */
    referenceSerialization?: "label" | "identity";
    onChange: (value: string) => void;
    onSubmit?: () => void;
    /** Prompt panels use plain Enter; chat composers may require Ctrl/Cmd+Enter. */
    submitShortcut?: "enter" | "mod-enter";
    ariaLabel?: string;
    className?: string;
    style?: CSSProperties;
    placeholder?: string;
    enableSkills?: boolean;
    projectId?: string;
    /** Optional fresh, project-scoped catalog for callers with their own registry subscription. */
    skillCatalog?: SkillCatalogEntry[];
};

type MentionState = {
    kind: "reference" | "skill";
    query: string;
    rect: DOMRect | null;
};

type Token =
    | { type: "text"; value: string }
    | { type: "reference"; label: string }
    | { type: "skill"; skillId: string };

// Prompt-panel contentEditable input: @ references embed thumbnail chips instead of plain label text.
// Serialization converts chips back to reference labels so the generated value matches the former textarea semantics.
export function CanvasPromptChipInput({ value, references, referenceSerialization="label", onChange, onSubmit, submitShortcut = "enter", ariaLabel, className, style, placeholder, enableSkills = false, projectId, skillCatalog }: Props) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const storedCatalog = useSkillStore((state) => state.catalog);
    const catalog = skillCatalog ?? storedCatalog;
    const loaded = useSkillStore((state) => state.loaded);
    const refreshSkills = useSkillStore((state) => state.refresh);
    useEffect(() => { if (enableSkills && !skillCatalog && !loaded) void refreshSkills().catch(() => undefined); }, [enableSkills, skillCatalog, loaded, refreshSkills]);
    const editorRef = useRef<HTMLDivElement>(null);
    const composingRef = useRef(false);
    // Track the last value emitted to the parent. An identical focused value is this component's own echo,
    // so skip rebuilding to preserve the caret and IME. Rebuild external changes even while focused.
    const lastEmittedRef = useRef(value);
    const [mention, setMention] = useState<MentionState | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);
    const [imagePreview, setImagePreview] = useState<string | null>(null);

    const activeReferences = useMemo(() => references.filter((item) => item.active), [references]);
    const referenceToken=(item:CanvasResourceReference)=>referenceSerialization==="identity"?
        canvasResourceReferenceToken(item):item.label;
    const referenceByLabel = useMemo(() => new Map(activeReferences.map((item) => [referenceToken(item), item])), [activeReferences,referenceSerialization]);
    // Match longer labels first so a shorter label cannot split a longer one.
    const activeLabels = useMemo(() => Array.from(new Set(activeReferences.map(referenceToken))).sort((a, b) => b.length - a.length), [activeReferences,referenceSerialization]);
    const tokens = useMemo(() => parseTokens(value, activeLabels), [value, activeLabels]);

    const candidates = useMemo(() => {
        if (!mention || mention.kind !== "reference") return [];
        const query = mention.query.trim().toLowerCase();
        if (!query) return activeReferences;
        return activeReferences.filter((item) => `${item.label} ${item.title} ${item.kind} ${item.text || ""}`.toLowerCase().includes(query));
    }, [mention, activeReferences]);
    const skillCandidates = useMemo(() => {
        if (!mention || mention.kind !== "skill") return [];
        const q = mention.query.trim().toLowerCase();
        return catalog.filter((entry) => isEnabledSkillInProject(entry, projectId) && (!q || (entry.name + " " + entry.description).toLowerCase().includes(q)));
    }, [catalog, mention, projectId]);

    // Rebuild the DOM from value when unfocused, or when a focused value is an external change rather than an emitted echo.
    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        if (document.activeElement === editor && value === lastEmittedRef.current) return;
        editor.textContent = "";
        tokens.forEach((token) => {
            if (token.type === "text") {
                editor.append(document.createTextNode(token.value));
                return;
            }
            if (token.type === "skill") {
                editor.append(createSkillChip(token.skillId, catalog.find((entry) => entry.id === token.skillId)?.name || token.skillId, theme));
                return;
            }
            const reference = referenceByLabel.get(token.label);
            if (reference) editor.append(createReferenceChip(reference, theme, setImagePreview,referenceToken(reference)));
            else editor.append(document.createTextNode(token.label));
        });
        lastEmittedRef.current = value;
    }, [tokens, referenceByLabel, catalog, theme, value]);

    const emit = (next: string) => {
        lastEmittedRef.current = next;
        onChange(next);
    };

    const syncFromEditor = () => {
        const editor = editorRef.current;
        if (!editor) return;
        emit(serializeEditor(editor));
        syncMention();
    };

    const syncMention = () => {
        const text = textBeforeCaret();
        const slash = enableSkills ? activeSkillSlash(text) : null;
        const at = /@([^\s@]*)$/.exec(text);
        if (slash !== null) setMention({ kind: "skill", query: slash, rect: caretRect() });
        else if (at && activeReferences.length) setMention({ kind: "reference", query: at[1] || "", rect: caretRect() });
        else { closeMention(); return; }
        setActiveIndex(0);
    };

    const closeMention = () => {
        setMention(null);
        setActiveIndex(0);
    };

    const insertReference = (reference: CanvasResourceReference) => {
        const editor = editorRef.current;
        if (!editor) return;
        removeActiveMention("reference");
        const chip = createReferenceChip(reference, theme, setImagePreview,referenceToken(reference));
        const space = document.createTextNode(" ");
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (range) {
            range.insertNode(space);
            range.insertNode(chip);
            range.setStartAfter(space);
            range.collapse(true);
            selection?.removeAllRanges();
            selection?.addRange(range);
        } else {
            editor.append(chip, space);
            placeCaretAtEnd(editor);
        }
        closeMention();
        emit(serializeEditor(editor));
    };

    const insertSkill = (skill: SkillCatalogEntry) => {
        const editor = editorRef.current;
        if (!editor) return;
        removeActiveMention("skill");
        const chip = createSkillChip(skill.id, skill.name, theme);
        const space = document.createTextNode(" ");
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (range) {
            range.insertNode(space);
            range.insertNode(chip);
            range.setStartAfter(space);
            range.collapse(true);
            selection?.removeAllRanges();
            selection?.addRange(range);
        } else {
            editor.append(chip, space);
            placeCaretAtEnd(editor);
        }
        closeMention();
        emit(serializeEditor(editor));
    };
    const showPlaceholder = !value.trim();

    return (
        <div className="relative w-full">
            {showPlaceholder && placeholder ? (
                <div className="pointer-events-none absolute left-3 top-2 text-sm leading-5" style={{ color: theme.node.placeholder }}>
                    {placeholder}
                </div>
            ) : null}
            <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                role="textbox"
                aria-multiline="true"
                aria-label={ariaLabel}
                className={`${className || ""} overflow-y-auto whitespace-pre-wrap break-words outline-none`}
                style={{ ...style, cursor: "text" }}
                onInput={() => {
                    if (!composingRef.current) syncFromEditor();
                }}
                onCompositionStart={() => {
                    composingRef.current = true;
                }}
                onCompositionEnd={() => {
                    composingRef.current = false;
                    syncFromEditor();
                }}
                onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                    event.stopPropagation();
                    if (isImeComposing(event)) return;
                    if (mention && event.key === "Escape") {
                        event.preventDefault();
                        closeMention();
                        return;
                    }
                    const menuSize = mention?.kind === "skill" ? skillCandidates.length : candidates.length;
                    if (mention && menuSize) {
                        if (event.key === "ArrowDown") {
                            event.preventDefault();
                            setActiveIndex((index) => (index + 1) % menuSize);
                            return;
                        }
                        if (event.key === "ArrowUp") {
                            event.preventDefault();
                            setActiveIndex((index) => (index - 1 + menuSize) % menuSize);
                            return;
                        }
                        if (event.key === "Enter") {
                            event.preventDefault();
                            if (mention.kind === "skill") insertSkill(skillCandidates[Math.min(activeIndex, skillCandidates.length - 1)]);
                            else insertReference(candidates[Math.min(activeIndex, candidates.length - 1)]);
                            return;
                        }
                        if (event.key === "Escape") {
                            event.preventDefault();
                            closeMention();
                            return;
                        }
                    }
                    if ((event.key === "Backspace" || event.key === "Delete") && deleteAdjacentReference(event.key)) {
                        event.preventDefault();
                        requestAnimationFrame(syncFromEditor);
                        return;
                    }
                    if (onSubmit && (submitShortcut === "mod-enter" ? event.key === "Enter" && (event.ctrlKey || event.metaKey) : isPlainEnterKey(event))) {
                        event.preventDefault();
                        onSubmit();
                        return;
                    }
                    requestAnimationFrame(syncMention);
                }}
                onScroll={closeMention}
                onBlur={() => window.setTimeout(closeMention, 120)}
            />
            {mention?.kind === "reference" && candidates.length ? (
                <MentionMenu rect={mention.rect} query={mention.query} references={candidates} activeIndex={Math.min(activeIndex, candidates.length - 1)} theme={theme} onSelect={insertReference} />
            ) : null}
            {mention?.kind === "skill" ? <SkillSlashMenu rect={mention.rect} entries={skillCandidates} activeIndex={Math.min(activeIndex, Math.max(0, skillCandidates.length - 1))} theme={theme} onSelect={insertSkill} /> : null}
            {imagePreview ? <Image src={imagePreview} alt={i18n.t("canvas.composer.imagePreview")} style={{ display: "none" }} preview={{ visible: true, src: imagePreview, onVisibleChange: (visible) => !visible && setImagePreview(null) }} /> : null}
        </div>
    );
}

function MentionMenu({ rect, query, references, activeIndex, theme, onSelect }: { rect: DOMRect | null; query: string; references: CanvasResourceReference[]; activeIndex: number; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; onSelect: (reference: CanvasResourceReference) => void }) {
    const selectedRef = useRef(false);
    const activeItemRef = useRef<HTMLButtonElement | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const [viewport, setViewport] = useState(() => ({
        width: window.innerWidth, height: window.innerHeight,
    }));
    const [anchor, setAnchor] = useState(rect);
    const activeReferenceId = references[activeIndex]?.id;

    useEffect(() => { setAnchor(rect); }, [rect]);
    useEffect(() => {
        const resize = () => {
            setViewport({ width: window.innerWidth, height: window.innerHeight });
            setAnchor(caretRect() || rect);
        };
        window.addEventListener("resize", resize);
        return () => window.removeEventListener("resize", resize);
    }, [rect]);
    useEffect(() => {
        if (listRef.current) listRef.current.scrollTop = 0;
    }, [query]);
    useEffect(() => {
        keepMentionOptionVisible(listRef.current, activeItemRef.current);
    }, [activeIndex, activeReferenceId, viewport, query]);

    const selectReference = (reference: CanvasResourceReference) => {
        if (selectedRef.current) return;
        selectedRef.current = true;
        onSelect(reference);
    };

    const stopCanvasInteraction = (event: PointerEvent | MouseEvent) => event.stopPropagation();

    const placement = anchoredMentionMenuPlacement(anchor || new DOMRect(16, 16, 0, 0),
        viewport,
        { width: 256, count: references.length });

    return createPortal(
        <div
            data-canvas-resource-mention-menu="true"
            data-canvas-no-zoom
            className="z-[1200] rounded-xl border shadow-2xl backdrop-blur-md"
            style={{ ...placement, position: "fixed", boxSizing: "border-box", overflow: "hidden", background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onPointerDown={stopCanvasInteraction}
            onMouseDown={stopCanvasInteraction}
            onWheel={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
        >
            <div
                ref={listRef}
                data-canvas-resource-mention-scroll="true"
                className="p-1"
                style={{
                    boxSizing: "border-box",
                    maxHeight: Math.max(0, placement.maxHeight - 2),
                    overflowY: "auto",
                    overflowX: "hidden",
                    overscrollBehavior: "contain",
                }}
            >
                {references.map((reference, index) => (
                    <button
                        key={reference.id}
                        ref={index === activeIndex ? activeItemRef : undefined}
                        type="button"
                        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition"
                        style={{ background: index === activeIndex ? theme.toolbar.activeBg : "transparent", color: index === activeIndex ? theme.toolbar.activeText : theme.node.text }}
                        onPointerDown={(event) => {
                            // A touch gesture must be able to scroll instead of selecting on contact.
                            if (event.pointerType === "touch") return;
                            event.preventDefault();
                            event.stopPropagation();
                            selectReference(reference);
                        }}
                        onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            selectReference(reference);
                        }}
                    >
                        <ReferencePreview reference={reference} />
                        <span className="min-w-0 flex-1">
                            <span className="block font-medium">{reference.label}</span>
                            <span className="block truncate opacity-65">{reference.text || reference.title}</span>
                        </span>
                    </button>
                ))}
            </div>
        </div>,
        document.body,
    );
}

function ReferencePreview({ reference }: { reference: CanvasResourceReference }) {
    if (reference.kind === "image" && reference.previewUrl) return <img src={reference.previewUrl} alt="" className="size-9 rounded-md object-cover" />;
    if (reference.kind === "video" && reference.previewUrl) return <video src={reference.previewUrl} className="size-9 rounded-md bg-black object-cover" muted preload="metadata" />;
    const Icon = reference.kind === "audio" ? Music2 : reference.kind === "video" ? Video : reference.kind === "image" ? ImageIcon : reference.kind === "node" ? Layers3 : FileText;
    return (
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-black/10">
            <Icon className="size-4" />
        </span>
    );
}

function createReferenceChip(reference: CanvasResourceReference, theme: (typeof canvasThemes)[keyof typeof canvasThemes], onImagePreview: (url: string) => void,serializedLabel=reference.label) {
    const wrapper = document.createElement("span");
    wrapper.contentEditable = "false";
    wrapper.dataset.refLabel = serializedLabel;
    if (reference.kind === "image" && reference.previewUrl) {
        const image = document.createElement("img");
        image.src = reference.previewUrl;
        image.alt = reference.title;
        image.className = "size-6 rounded object-cover";
        wrapper.className = "mx-px inline-flex size-6 items-center justify-center overflow-hidden rounded align-middle";
        wrapper.appendChild(image);
        wrapper.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            onImagePreview(reference.previewUrl || "");
        });
    } else {
        wrapper.className = "mx-px inline-flex h-6 max-w-40 items-center justify-center overflow-hidden rounded-md border px-1 text-xs leading-none align-middle";
        Object.assign(wrapper.style, { background: theme.toolbar.panel, borderColor: theme.node.stroke, color: theme.node.text } as CSSProperties);
        wrapper.title = reference.text || reference.title;
        const text = document.createElement("span");
        text.className = "block truncate";
        text.textContent = reference.kind === "text" ? reference.text || reference.title : reference.label;
        wrapper.appendChild(text);
    }
    return wrapper;
}

function createSkillChip(skillId: string, label: string, theme: (typeof canvasThemes)[keyof typeof canvasThemes]) {
    const wrapper = document.createElement("span");
    wrapper.contentEditable = "false";
    wrapper.dataset.skillId = skillId;
    wrapper.className = "mx-px inline-flex h-6 max-w-44 items-center justify-center overflow-hidden rounded-md border px-1 text-xs font-bold leading-none align-middle";
    Object.assign(wrapper.style, { background: theme.toolbar.panel, borderColor: theme.node.stroke, color: theme.node.text });
    wrapper.title = label;
    const text = document.createElement("span");
    text.className = "block min-w-0 truncate";
    text.textContent = label;
    wrapper.appendChild(text);
    return wrapper;
}

function serializeEditor(editor: HTMLElement) {
    return serializeNodes(editor.childNodes).replace(/﻿/g, "");
}

function serializeNodes(nodes: NodeListOf<ChildNode>) {
    let result = "";
    nodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) result += node.textContent || "";
        if (!(node instanceof HTMLElement)) return;
        const label = node.dataset.refLabel;
        if (label) result += label;
        else if (node.dataset.skillId) result += skillMentionToken(node.dataset.skillId);
        else if (node.tagName === "BR") result += "\n";
        else result += serializeNodes(node.childNodes);
    });
    return result;
}

function removeActiveMention(kind: "reference" | "skill") {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    const text = textBeforeCaret();
    const match = kind === "skill" ? /(?:^|\s)\/([^\s/]*)$/.exec(text) : /@([^\s@]*)$/.exec(text);
    if (!match) return;
    range.setStart(range.startContainer, Math.max(0, range.startOffset - (match[1] || "").length - 1));
    range.deleteContents();
}

// Chips are atomic contentEditable="false" blocks and are removed as a unit with adjacent Backspace/Delete presses.
function deleteAdjacentReference(key: string) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return false;
    const range = selection.getRangeAt(0);
    const target = adjacentReferenceNode(range, key);
    if (!target) return false;
    const nextCaretNode = document.createTextNode("");
    target.replaceWith(nextCaretNode);
    range.setStart(nextCaretNode, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
}

function adjacentReferenceNode(range: Range, key: string) {
    const container = range.startContainer;
    const offset = range.startOffset;
    const previous = key === "Backspace";
    if (container.nodeType === Node.TEXT_NODE) {
        const text = container.textContent || "";
        if ((previous && offset > 0) || (!previous && offset < text.length)) return null;
        return findReferenceSibling(container, previous);
    }
    const children = Array.from(container.childNodes);
    return findReferenceSibling(children[previous ? offset - 1 : offset] || container, previous, true);
}

function findReferenceSibling(node: Node, previous: boolean, includeSelf = false): HTMLElement | null {
    let current: Node | null = includeSelf ? node : previous ? node.previousSibling : node.nextSibling;
    while (current && current.nodeType === Node.TEXT_NODE && !(current.textContent || "").trim()) current = previous ? current.previousSibling : current.nextSibling;
    return current instanceof HTMLElement && (current.dataset.refLabel || current.dataset.skillId) ? current : null;
}

function textBeforeCaret() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return "";
    const range = selection.getRangeAt(0).cloneRange();
    const editor = closestEditor(range.startContainer);
    if (!editor) return "";
    range.setStart(editor, 0);
    return range.toString();
}

function caretRect(): DOMRect | null {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    if (rect.width || rect.height || rect.left || rect.top) return rect;
    // Chromium can give a zero-size rectangle for a collapsed caret. Measure the
    // adjacent text glyph instead of falling back to the whole multiline editor.
    const node = range.startContainer;
    const offset = range.startOffset;
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.length) {
        const glyph = range.cloneRange();
        const start = offset > 0 ? offset - 1 : 0;
        glyph.setStart(node, start);
        glyph.setEnd(node, Math.min(start + 1, node.textContent.length));
        const boxes = glyph.getClientRects();
        const box = boxes.length ? boxes[boxes.length - 1] : null;
        if (box && (box.height || box.width || box.left || box.top))
            return new DOMRect(offset > 0 ? box.right : box.left, box.top, 0, box.height);
    }
    const editor = closestEditor(range.startContainer);
    if (!editor) return null;
    const bounds = editor.getBoundingClientRect();
    return new DOMRect(bounds.left, bounds.top, 0, bounds.height ? Math.min(20, bounds.height) : 0);
}

function closestEditor(node: Node) {
    const element = node instanceof Element ? node : node.parentElement;
    return element?.closest("[contenteditable='true']") || null;
}

function placeCaretAtEnd(element: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

// Split value into text fragments and matching active labels, which are already sorted by descending length.
function parseTokens(value: string, labels: string[]): Token[] {
    if (!value) return [];
    const escaped = labels.map(escapeRegExp).join("|");
    const pattern = new RegExp("(/\\[skill:[a-z0-9]+(?:-[a-z0-9]+)*\\]" + (escaped ? "|" + escaped : "") + ")", "g");
    const tokens: Token[] = [];
    let lastIndex = 0;
    for (const match of value.matchAll(pattern)) {
        if (match.index === undefined) continue;
        if (match.index > lastIndex) tokens.push({ type: "text", value: value.slice(lastIndex, match.index) });
        if (match[0].startsWith("/[skill:")) tokens.push({ type: "skill", skillId: match[0].slice(8, -1) });
        else tokens.push({ type: "reference", label: match[0] });
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < value.length) tokens.push({ type: "text", value: value.slice(lastIndex) });
    return tokens;
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clamp(value: number, min: number, max: number) {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
}
