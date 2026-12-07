import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ImageIcon, List, Music2, Settings2, Video, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { canvasPopupPosition } from "@/lib/canvas/canvas-popup-position";
import type { ConnectionCreateType } from "@/lib/canvas/canvas-port-connections";
import { useThemeStore } from "@/stores/use-theme-store";
import { listNodeDefinitions } from "@/lib/canvas/node-registry";
import { CanvasNodeType, type ConnectionHandle, type Position, type ViewportTransform } from "@/types/canvas";

export type PendingConnectionCreate = {
    connection: ConnectionHandle;
    position: Position;
};

type CanvasMenuLocation = {
    canvasRef: RefObject<HTMLDivElement | null>;
    viewport: ViewportTransform;
};

const canvasCreateMenuClassName = "z-[1200] max-h-[70vh] w-[248px] overflow-y-auto rounded-[14px] border p-2 shadow-2xl backdrop-blur thin-scrollbar";

const connectionOptions = {
    [CanvasNodeType.Text]: { icon: List, label: "canvas.createMenu.text" },
    [CanvasNodeType.Image]: { icon: ImageIcon, label: "canvas.createMenu.image" },
    [CanvasNodeType.Video]: { icon: Video, label: "canvas.createMenu.video" },
    [CanvasNodeType.Audio]: { icon: Music2, label: "canvas.createMenu.audio" },
    [CanvasNodeType.Config]: { icon: Settings2, label: "canvas.createMenu.config" },
} as const;

/** Keep canvas-world anchors, but render menus as fixed-size screen overlays. */
function useCanvasMenuPlacement(anchor: Position, { canvasRef, viewport }: CanvasMenuLocation) {
    const menuRef = useRef<HTMLDivElement>(null);
    const [screenPosition, setScreenPosition] = useState<Position | null>(null);

    useLayoutEffect(() => {
        const update = () => {
            const container = canvasRef.current;
            const menu = menuRef.current;
            if (!container || !menu) return;
            const next = canvasPopupPosition(
                anchor,
                viewport,
                container.getBoundingClientRect(),
                { width: menu.offsetWidth || 248, height: menu.offsetHeight || 400 },
                { width: window.innerWidth, height: window.innerHeight },
            );
            setScreenPosition((current) => current?.x === next.x && current.y === next.y ? current : next);
        };
        update();
        window.addEventListener("resize", update);
        window.addEventListener("scroll", update, true);
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
        if (canvasRef.current) observer?.observe(canvasRef.current);
        if (menuRef.current) observer?.observe(menuRef.current);
        return () => {
            window.removeEventListener("resize", update);
            window.removeEventListener("scroll", update, true);
            observer?.disconnect();
        };
    }, [anchor.x, anchor.y, canvasRef, viewport.k, viewport.x, viewport.y]);

    return {
        menuRef,
        style: {
            position: "fixed" as const,
            left: screenPosition?.x ?? 0,
            top: screenPosition?.y ?? 0,
            visibility: screenPosition ? "visible" as const : "hidden" as const,
        },
    };
}

export function ConnectionCreateMenu({
    pending,
    candidates,
    occupied,
    canvasRef,
    viewport,
    onCreate,
    onClose,
}: {
    pending: PendingConnectionCreate;
    candidates: readonly ConnectionCreateType[];
    occupied: boolean;
    onCreate: (type: ConnectionCreateType) => void;
    onClose: () => void;
} & CanvasMenuLocation) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const { menuRef, style } = useCanvasMenuPlacement(pending.position, { canvasRef, viewport });

    useEffect(() => {
        const closeOnOutsidePointer = (event: PointerEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
        };
        document.addEventListener("pointerdown", closeOnOutsidePointer, true);
        return () => document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
    }, [onClose, menuRef]);

    return createPortal(
        <div
            ref={menuRef}
            className={canvasCreateMenuClassName}
            data-connection-create-menu
            data-canvas-no-zoom
            style={{ ...style, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-xs font-medium" style={{ color: theme.node.muted }}>
                    {t("canvas.createMenu.fromNode")}
                </span>
                <button type="button" className="grid size-7 place-items-center rounded-lg text-base opacity-55 transition hover:bg-white/10 hover:opacity-100" onClick={onClose} aria-label={t("canvas.createMenu.close")}>
                    ×
                </button>
            </div>
            <div className="grid gap-1">
                {candidates.map((type) => {
                    const { icon: Icon, label } = connectionOptions[type];
                    return <ConnectionCreateOption compact key={type} theme={theme} icon={<Icon className="size-5" />} title={t(label)} onClick={() => onCreate(type)} />;
                })}
                {candidates.length === 0 && (
                    <p role="status" className="px-2 py-1 text-sm" style={{ color: theme.node.muted }}>
                        {t(occupied ? "canvas.createMenu.disconnectFirst" : "canvas.createMenu.noCompatibleNodes")}
                    </p>
                )}
            </div>
        </div>,
        document.body,
    );
}

export function ConnectionCreateOption({ theme, icon, title, description, onClick, compact = false }: { compact?: boolean; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; icon: React.ReactNode; title: string; description?: string; onClick?: () => void }) {
    return (
        <button
            type="button"
            className={`flex w-full cursor-pointer items-center text-left transition ${compact ? "h-11 gap-2.5 rounded-lg px-2" : "h-16 gap-3 rounded-2xl px-3"}`}
            style={{ color: theme.node.text }}
            onClick={onClick}
            onMouseEnter={(event) => (event.currentTarget.style.background = theme.node.fill)}
            onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}
        >
            <span className={`grid shrink-0 place-items-center ${compact ? "size-8 rounded-lg [&>svg]:size-4" : "size-11 rounded-xl"}`} style={{ background: theme.node.fill, color: theme.node.muted }}>
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className={`flex items-center gap-2 leading-5 ${compact ? "text-sm font-semibold" : "text-base font-semibold"}`}>{title}</span>
                {description ? (
                    <span className="mt-1 block truncate text-sm" style={{ color: theme.node.muted }}>
                        {description}
                    </span>
                ) : null}
            </span>
        </button>
    );
}

export function NodeCreateMenu({ position, canvasRef, viewport, onCreate, onClose }: { position: Position; onCreate: (type: string) => void; onClose: () => void } & CanvasMenuLocation) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const { menuRef, style } = useCanvasMenuPlacement(position, { canvasRef, viewport });
    const definitions = listNodeDefinitions().filter((def) => def.showInCreateMenu !== false);

    useEffect(() => {
        const handlePointerDown = (event: PointerEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
        };
        document.addEventListener("pointerdown", handlePointerDown, true);
        return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    }, [onClose, menuRef]);

    return createPortal(
        <div
            ref={menuRef}
            className={canvasCreateMenuClassName}
            data-canvas-no-zoom
            style={{ ...style, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-xs font-medium" style={{ color: theme.node.muted }}>
                    {t("canvas.createMenu.select")}
                </span>
                <button type="button" className="grid size-7 place-items-center rounded-lg opacity-55 transition hover:opacity-100" onClick={onClose} aria-label={t("canvas.createMenu.close")}>
                    <X className="size-4" />
                </button>
            </div>
            <div className="grid gap-1">
                {definitions.map((def) => (
                    <ConnectionCreateOption compact key={def.type} theme={theme} icon={def.icon} title={def.title} description={def.description} onClick={() => onCreate(def.type)} />
                ))}
            </div>
        </div>,
        document.body,
    );
}
