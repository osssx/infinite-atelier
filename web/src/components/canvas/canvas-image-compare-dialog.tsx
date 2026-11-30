import { useCallback, useRef, useState, type PointerEvent } from "react";
import { Modal, Button } from "antd";
import { ArrowLeftRight, GripVertical, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslation } from "react-i18next";

type CompareImage = { src: string; title: string };
const minZoom = 100;
const maxZoom = 1600;
const zoomStep = 25;
const initialView = { zoom: minZoom, x: 0, y: 0 };

function clampOffset(offset: number, zoom: number) {
    const limit = (zoom - minZoom) / 2;
    return Math.max(-limit, Math.min(limit, offset));
}

function zoomView(view: typeof initialView, delta: number, x = 0, y = 0) {
    const zoom = Math.max(minZoom, Math.min(maxZoom, view.zoom + delta));
    if (zoom === view.zoom) return view;
    const ratio = zoom / view.zoom;
    return { zoom, x: clampOffset(x + (view.x - x) * ratio, zoom), y: clampOffset(y + (view.y - y) * ratio, zoom) };
}

export function CanvasImageCompareDialog({ images, onClose }: { images: [CompareImage, CompareImage]; onClose: () => void }) {
    const { t } = useTranslation();
    const [position, setPosition] = useState(50);
    const [swapped, setSwapped] = useState(false);
    const [failed, setFailed] = useState(false);
    const [view, setView] = useState(initialView);
    const [panning, setPanning] = useState(false);
    const drag = useRef<{ pointerId: number; pan: boolean; x: number; y: number } | null>(null);
    const viewportRef = useCallback((viewport: HTMLDivElement | null) => {
        if (!viewport) return;
        const handleWheel = (event: WheelEvent) => {
            if (!event.deltaY) return;
            const rect = viewport.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            event.preventDefault();
            const x = (event.clientX - rect.left) / rect.width * 100 - 50;
            const y = (event.clientY - rect.top) / rect.height * 100 - 50;
            const delta = event.deltaY < 0 ? zoomStep : -zoomStep;
            setView((current) => zoomView(current, delta, x, y));
        };
        viewport.addEventListener("wheel", handleWheel, { passive: false });
        return () => viewport.removeEventListener("wheel", handleWheel);
    }, []);
    const imageStyle = { transform: `translate(${view.x}%, ${view.y}%) scale(${view.zoom / 100})` };
    const [first, second] = swapped ? [images[1], images[0]] : images;
    const updatePosition = (event: PointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setPosition(Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100)));
    };
    return (
        <Modal open title={t("canvas.controls.compareImages")} onCancel={onClose} footer={null} width="min(1100px, 94vw)" centered destroyOnHidden>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>{t("canvas.imageCompare.hint")}</span>
                <div className="flex flex-wrap items-center gap-2">
                    <Button size="small" aria-label={t("canvas.imageCompare.zoomOut")} title={t("canvas.imageCompare.zoomOut")} icon={<ZoomOut size={14} />} disabled={view.zoom === minZoom} onClick={() => setView((current) => zoomView(current, -zoomStep))} />
                    <Button size="small" aria-label={t("canvas.imageCompare.resetZoom", { zoom: view.zoom })} title={t("canvas.imageCompare.resetZoom", { zoom: view.zoom })} onClick={() => setView(initialView)}>{view.zoom}%</Button>
                    <Button size="small" aria-label={t("canvas.imageCompare.zoomIn")} title={t("canvas.imageCompare.zoomIn")} icon={<ZoomIn size={14} />} disabled={view.zoom === maxZoom} onClick={() => setView((current) => zoomView(current, zoomStep))} />
                    <Button size="small" icon={<ArrowLeftRight size={14} />} onClick={() => setSwapped((value) => !value)}>{t("canvas.imageCompare.swap")}</Button>
                </div>
            </div>
            <div
                ref={viewportRef}
                className="relative h-[65dvh] min-h-48 touch-none select-none overflow-hidden rounded-xl border border-border bg-muted"
                style={panning ? { cursor: "grabbing" } : undefined}
                onPointerDown={(event) => {
                    if (drag.current || event.button !== 0) return;
                    const pan = event.shiftKey && view.zoom > minZoom;
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { pointerId: event.pointerId, pan, x: event.clientX, y: event.clientY };
                    if (pan) setPanning(true);
                    else updatePosition(event);
                }}
                onPointerMove={(event) => {
                    const active = drag.current;
                    if (active?.pointerId !== event.pointerId) return;
                    if (!active.pan) {
                        updatePosition(event);
                        return;
                    }
                    const { width, height } = event.currentTarget.getBoundingClientRect();
                    if (!width || !height) return;
                    const dx = (event.clientX - active.x) / width * 100;
                    const dy = (event.clientY - active.y) / height * 100;
                    active.x = event.clientX;
                    active.y = event.clientY;
                    setView((current) => ({
                        zoom: current.zoom,
                        x: clampOffset(current.x + dx, current.zoom),
                        y: clampOffset(current.y + dy, current.zoom),
                    }));
                }}
                onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
                onPointerCancel={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
                onLostPointerCapture={(event) => {
                    if (drag.current?.pointerId !== event.pointerId) return;
                    drag.current = null;
                    setPanning(false);
                }}
            >
                <img src={second.src} alt={second.title} draggable={false} onError={() => setFailed(true)} className="pointer-events-none absolute inset-0 h-full w-full object-contain" style={imageStyle} />
                <div className="pointer-events-none absolute inset-0 bg-muted" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}>
                    <img src={first.src} alt={first.title} draggable={false} onError={() => setFailed(true)} className="h-full w-full object-contain" style={imageStyle} />
                </div>
                <div className="pointer-events-none absolute left-3 top-3 max-w-[40%] truncate rounded-md bg-black/65 px-2 py-1 text-xs text-white">A · {first.title}</div>
                <div className="pointer-events-none absolute right-3 top-3 max-w-[40%] truncate rounded-md bg-black/65 px-2 py-1 text-xs text-white">B · {second.title}</div>
                <div
                    role="slider" tabIndex={0} aria-label={t("canvas.imageCompare.divider")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(position)}
                    className="absolute inset-y-0 w-0.5 -translate-x-1/2 cursor-ew-resize bg-white shadow-[0_0_4px_#0008] outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    style={{ left: `${position}%` }}
                    onKeyDown={(event) => {
                        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                        event.preventDefault();
                        setPosition((value) => event.key === "Home" ? 0 : event.key === "End" ? 100 : Math.max(0, Math.min(100, value + (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 10 : 1))));
                    }}
                >
                    <span className="absolute left-1/2 top-1/2 grid h-11 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-black/15 bg-white text-slate-700 shadow-md"><GripVertical size={18} /></span>
                </div>
            </div>
            {failed ? <p role="alert" className="mt-2 text-xs text-red-500">{t("canvas.imageCompare.loadError")}</p> : null}
        </Modal>
    );
}
