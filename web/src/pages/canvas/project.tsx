import {applyDramaProduction,buildDramaVideoInput,dramaVideoMissingReferenceIds} from "@/features/canvas-assistant/drama-pipeline-media";
import {auditDramaProduction} from "@/features/canvas-assistant/drama-production-audit";
import type { CanvasBackendProject } from "@/features/backend-sync/canvas-api";
import {flushSync} from "react-dom";
import type { WheelZoomDirection } from "@/lib/canvas/canvas-wheel-pressure";
import {createVideoAudioExtractionController,extractedAudioMetadata,audioExtractionErrorMessage,type ExtractedAudio} from "@/features/backend-sync/video-audio-extraction";
import { isResourceNode, buildNodeMentionReferencesFromIndex } from "@/lib/canvas/canvas-resource-references";
import {buildAssistantResourceReferences} from "@/features/canvas-assistant/canvas-assistant-resources";
import { CanvasImageCompareDialog } from "@/components/canvas/canvas-image-compare-dialog";
import { playCanvasVideosFromStart } from "@/lib/canvas/video-sync-playback";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {initialHydrationNeedsGraphSave} from "@/features/backend-sync/canvas-initial-hydration";
import { Group, Video } from "lucide-react";
import { saveAs } from "file-saver";
import { useTranslation } from "react-i18next";

import { MissingSkillVersionError, resolveManualSkillContext, withManualSkillMessages, type ManualSkillContext } from "@/features/skills/skill-manual";
import { prepareAutomaticSkillCatalog, withAutomaticSkillCatalog, isUnsupportedSkillToolsError, type AutomaticSkillPlan } from "@/features/skills/skill-auto";
import { isSkillToolsKnownUnsupported, rememberSupportedSkillTools, rememberUnsupportedSkillTools } from "@/features/skills/skill-tool-capability";
import { extractSkillMentions, resolvePromptSkillBinding, showLegacySkillMentions } from "@/features/skills/skill-mentions";
import type { VideoGenerationRequest } from "@/services/api/video";
import { defaultConfig, modelMatchesCapability, resolveModelChannel, resolveModelScript, modelOptionName, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import {recoverLegacyGeneratedImageSize} from "@/lib/canvas/canvas-generated-image-size";
import {recoverLegacyGeneratedVideoSize} from "@/lib/canvas/canvas-generated-video-size";
import { getImageBlob } from "@/services/image-storage";
import { getMediaBlob } from "@/services/file-storage";
import {uploadCanvasImage as uploadImage,uploadCanvasMedia,isCanvasCasKey,canvasCasUrl} from "@/features/backend-sync/canvas-media";
const uploadMediaFile=(input:string|Blob,prefix="video")=>uploadCanvasMedia(input,prefix==="audio"?"audio":"video");
import { setPreviewGenerationSuspended } from "@/services/media-preview-storage";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { awaitAssetStorePersistence, useAssetStore } from "@/stores/use-asset-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { cullConnections, worldViewRect } from "@/lib/canvas/canvas-connection-culling";
import {resolveCanvasImage,resolveCanvasImageMask} from "@/lib/canvas/canvas-image-mask";
import {imageToDataUrl} from "@/services/image-storage";
import {analyzeImageForBbox,prepareBboxAnalysisImage} from "@/features/backend-sync/bbox-layout-analysis";
import { reuseCanvasVisibleList } from "@/lib/canvas/canvas-visible-list";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "@/lib/canvas/canvas-image-data";
import { fitNodeSize, nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { focusSelectionViewport, isFocusSelectionBlocked, isFocusSelectionKey } from "@/lib/canvas/canvas-focus-selection";
import { App, Button, Modal } from "antd";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@/constant/canvas";
import { ActiveConnectionOverlay, ConnectionLayer } from "@/components/canvas/canvas-connection-layer";
import { CanvasActionsProvider, type CanvasActions } from "@/components/canvas/canvas-actions";
import { nextTitleEditingNodeId, toolbarNodeDuringTitleEditing } from "@/components/canvas/canvas-title-editing";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CanvasConfigNodePanel } from "@/components/canvas/canvas-config-node-panel";
import { CanvasGraphIndexProvider } from "@/components/canvas/canvas-graph-context";
import { CanvasPerfBridge } from "@/components/canvas/canvas-perf-bridge";
import { pipelineSink } from "@/lib/canvas/canvas-perf-bridge-state";
import { CanvasNodeContextMenu } from "@/components/canvas/canvas-context-menu";
const CanvasAssistantPanel=lazy(()=>import("@/features/canvas-assistant/canvas-assistant-panel").then(mod=>({default:mod.CanvasAssistantPanel})));
import {buildCanvasAssistantContext,type AssistantContextScope} from "@/features/canvas-assistant/canvas-assistant-context";
import type {AssistantTaskGraphPreview} from "@/features/canvas-assistant/canvas-assistant-task-execution";
import {applyTaskEditPreview,assertCanvasEditCurrent,describeCanvasEdit,freezeCanvasEditContext,type FrozenCanvasEditContext} from "@/features/canvas-assistant/canvas-edit-authorization";
import {parseAssistantCanvasActions,applyAssistantCanvasActions,assistantCreatedSelection,type AssistantCanvasStage} from "@/features/canvas-assistant/canvas-assistant-actions";
import {planAssistantNodeRuns,type AssistantExecutionAction} from "@/features/canvas-assistant/canvas-assistant-node-control";
import {assistantWorkflowBinding,assistantWorkflowTemplateContext,assistantComfyWorkflowScalarContext} from "@/features/canvas-assistant/canvas-assistant-workflow-params";
import {assistantWorkflowPortContext} from "@/features/canvas-assistant/canvas-assistant-workflow-ports";
import type {ComfyWorkflowTemplate} from "@/features/comfy-workflow/template-schema";
import { isNativeTextEditorTarget } from "@/lib/canvas/canvas-text-context-menu";
import { isNativeDescendantEvent } from "@/lib/canvas/canvas-portal-events";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "@/components/canvas/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@/components/canvas/canvas-node-mask-edit-dialog";
import { CanvasNodeBBoxLayoutDialog } from "@/components/canvas/canvas-node-bbox-layout-dialog";
import {resolveComfyMediaDimensions,type ComfyMediaDimensions} from "@/features/comfy-workflow/comfy-media-dimensions";
import { bboxSizeForNode, applyBboxLayoutToGraph, bboxLayoutToModelJson, isSupportedBboxGenerationSize, validateBboxLayout, type BBoxLayout } from "@/lib/canvas/bbox-layout";
import { updateCanvasNodePrompt } from "@/lib/canvas/canvas-prompt-metadata";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import { CanvasVideoFrameDialog } from "@/components/canvas/canvas-video-frame-dialog";
import { CanvasAudioTrimDialog } from "@/components/canvas/canvas-audio-trim-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { buildNodeGenerationContext, buildNodeResponseMessages, hydrateNodeGenerationContext } from "@/components/canvas/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@/components/canvas/canvas-node-hover-toolbar";
import { CanvasTextVersionsModal } from "@/components/canvas/canvas-text-versions-modal";
import { TEXT_VERSIONS_LIMIT, canRestoreNodeVersion, isDramaVersionNode, supportsTextVersions, versionNodeContent, type TextVersion, type TextVersionSummary } from "@/features/canvas-text-versions";
import { AtelierCanvas } from "@/components/canvas/atelier-canvas";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { NodeLayer, type SharedNodeProps } from "@/components/canvas/canvas-node-layer";
import { SelectionOverlay } from "@/components/canvas/canvas-selection-overlay";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { CanvasToolbar } from "@/components/canvas/canvas-toolbar";
const DramaPipelineNodePanel = lazy(() => import("@/features/canvas-assistant/drama-pipeline-node-panel").then(m => ({default:m.DramaPipelineNodePanel})));
import {DramaNodeSummaryCard} from "@/features/canvas-assistant/drama-node-summary-card";
import type {DramaWorkspaceTab} from "@/features/canvas-assistant/drama-pipeline-node-panel";
import type {DramaWorkspaceFocus,WorkspacePendingRegistration} from "@/features/canvas-assistant/drama-creative-workspace";
const DramaCreativeWorkspace=lazy(()=>import("@/features/canvas-assistant/drama-creative-workspace").then(m=>({default:m.DramaCreativeWorkspace})));
import { DramaSourceNode } from "@/features/canvas-assistant/drama-source-node";
import {buildStoryTextSourceIndex,importBlankStoryNodes,storySourceState,storyTextSources} from "@/features/canvas-assistant/drama-story-upstream";
import {resolveStoryDraft,storyVersionConfirmed,storyDraftStatusLabel,rollbackStoryDraftPatch,storyDraftPatchMatches,type StoryDraftPatch} from "@/features/canvas-assistant/drama-story-state";
const DramaStoryHistorySummary=lazy(()=>import("@/features/canvas-assistant/drama-story-history-summary").then(m=>({default:m.DramaStoryHistorySummary})));
const DramaStoryEditor=lazy(()=>import("@/features/canvas-assistant/drama-story-editor").then(m=>({default:m.DramaStoryEditor})));
import {LazyCreativeNode} from "@/features/canvas-assistant/lazy-creative-node";
import {selectAssetDirectory} from "@/features/canvas-assistant/drama-asset-directory-state";
import {DRAMA_PIPELINE_NODE_TYPES,isInlineDramaNode, readAssetDraft, readStoryboardDraft } from "@/features/canvas-assistant/canvas-drama-pipeline";const isDramaPipelineNode=(type:string)=>Object.values(DRAMA_PIPELINE_NODE_TYPES).includes(type);
import { mergeLegacyDramaAssets, mergeLegacyDramaFirstFrames } from "@/features/canvas-assistant/drama-asset-migration";
import { planDramaBatchVideoConfigs, findDramaVideoConfigs } from "@/features/canvas-assistant/drama-video-config";
import {applyDramaVideoConfigReview,reviewDramaVideoConfig} from "@/features/canvas-assistant/drama-video-config-review";
import {resolveDramaShotGroupConfigs} from "@/features/canvas-assistant/drama-shot-group-plan";
import {readEpisodeDraft} from "../../../server/canvas-text-content.mjs";
import {buildDramaAssetUsage} from "@/features/canvas-assistant/drama-asset-usage-display";
import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasSidePanel } from "@/components/canvas/canvas-side-panel";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { DirectorPanel } from "@/components/canvas/director-panel";
import { commitAssistantCanvasGraphWithSaveBarrier, flushCanvasStorePersistence,awaitCanvasStorePersistence,ensureCreativeNodesLoaded,useCanvasStore,subscribeSavedCanvasGraph,savedCanvasGraphRevision } from "@/stores/canvas/use-canvas-store";
import { buildCanvasGraphIndex, reuseCanvasSemanticNodes } from "@/lib/canvas/canvas-graph-index";
import { connectCanvasPortsByDrag, connectionCreateOriginError, connectionCreateTypes, prepareCanvasCreationConnection, reconcileComfyArtifactConnections, type ConnectionCreateType } from "@/lib/canvas/canvas-port-connections";
import { getCanvasVisiblePorts, pickCanvasDropHandle } from "@/lib/canvas/canvas-ports";
import { exportSqliteCanvasProject } from "@/features/backend-sync/canvas-project-archive";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, imageMetadata, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import { findContainingGroupId, findGroupDropTarget, findGroupDropTargetFromDelta, fitViewportToNodes, getConnectionTargetAnchor, groupSelectedCanvasNodes, normalizeConnection, normalizeConnectionFromIndex, snapNodesIntoGroup } from "@/lib/canvas/canvas-node-geometry";
import { applyCanvasDragDelta, canvasDragDeltaFromPointer, clearCanvasDragPositionOverrides, resolveCanvasDragFinishDelta, setCanvasDragPositionOverrides } from "@/lib/canvas/canvas-drag-position-runtime";
import {
    audioExtension,
    buildAngleLabel,
    buildAnglePrompt,
    buildGenerationConfig,
    findRetrySourceNode,
    generationReferenceUrls,
    getGenerationCount,
    hydrateAssistantImages,
    hydrateCanvasImages,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType } from "@/lib/canvas/node-registry";
import { assertSeedanceTextModeReferences, resolveSeedanceInputAssignments } from "@/lib/canvas/seedance-input-assignments";
import { registerBuiltinNodes } from "@/components/canvas/nodes/builtin-nodes";
const ComfyWorkflowInstancePanel = lazy(() => import("@/features/comfy-workflow/comfy-workflow-instance-panel").then((m) => ({default:m.ComfyWorkflowInstancePanel})));
import { COMFY_WORKFLOW_MOCK_TYPE } from "@/lib/canvas/canvas-ports";
import { validateCanvasPortConnections } from "@/lib/canvas/canvas-port-connections";
import type {ComfyRunState} from "@/features/comfy-workflow/run-types";
import { getComfyTemplate } from "@/features/comfy-workflow/template-registry";
import { resolveCanvasComfyInstance } from "@/features/comfy-workflow/canvas-instance";
import { CanvasRefreshShell } from "@/components/canvas/canvas-refresh-shell";
import { prepareBackendComfyWorkflowRun, startBackendComfyWorkflowRun } from "@/features/backend-sync/backend-comfy-run";
import { dramaSketchComfyOverrides } from "@/features/canvas-assistant/drama-storyboard-sketch";
import {fingerprintBackendSource,fingerprintComfyTargetBinding} from "@/features/backend-sync/backend-source-fingerprint";
import {CanvasShotPanel,shotTakes,type ShotBatchItem,type ShotCheck} from "@/components/canvas/canvas-shot-panel";
import {isComfyRunActive} from "@/features/comfy-workflow/run-status";
import {resolveComfyWorkflowSelection} from "@/features/comfy-workflow/comfy-workflow-selection";
import {createSqliteComfyBridge} from "@/features/backend-sync/sqlite-comfy-bridge";
import {startSqliteModelGeneration,openAiImageSize} from "@/features/backend-sync/sqlite-model-generation";
import {submitAssistantTaskFrozenJob,type AssistantTaskJobContext} from "@/features/canvas-assistant/canvas-assistant-task-jobs";
import type {BackendJobView} from "@/types/backend-contracts";
type AssistantTaskJobSubmit=(payload:Record<string,unknown>)=>Promise<BackendJobView>;
import {findSqliteModelRetrySource} from "@/features/backend-sync/sqlite-model-retry-source";
import {freezeSqliteSkillCatalog,type FrozenSqliteSkillCatalog} from "@/features/backend-sync/frozen-sqlite-skills";
import { assertTextPromptSize } from "@/features/backend-sync/text-model-limits";
import {freezeSeedanceReferences} from "@/features/backend-sync/seedance-frozen-references";
import {capabilitiesForModel} from "@/services/api/video/model-capabilities";
import {validateSeedanceRequest} from "@/services/api/video/seedance-content";
import {resolveMediaCapabilities,supportedMediaModes,supportedMediaParameters,validateMediaRequest} from "@/services/media-capabilities";
import {ensureSqliteModelChannelForExecution,modelChannelProvider} from "@/features/backend-sync/model-channel-autoroute";
import {watchSqliteComfyJob} from "@/features/backend-sync/sqlite-comfy-job-watch";
import {waitForCanvasNodeCancellation,cancelCanvasNodeExecution,canvasSubmissionStopped,assertCanvasSubmissionActive,beginCanvasTextSubmission,trackCanvasTextJob,finishCanvasTextSubmission,getCanvasTextExecution,
    updateCanvasTextJob,finishCanvasTextJob,setCanvasTextExecutionScope,canvasModelExecutionPhase} from "@/features/backend-sync/canvas-text-execution-visual";
import {setCanvasComfyExecutionScope,setCanvasComfyExecution,observeCanvasComfyExecution,
    getCanvasComfyExecution,markCanvasComfyRunUnobservable,observeCanvasComfyLive} from "@/features/comfy-workflow/canvas-execution-visual";
import {refreshSqliteComfyArtifacts} from "@/features/backend-sync/sqlite-comfy-job-watch";
import {CanvasJobHistory} from "@/features/backend-sync/canvas-job-history";
import {canvasApi,CanvasApiError} from "@/features/backend-sync/canvas-api";
import {preserveValidCanvasViewport} from "@/features/backend-sync/canvas-state-persistence";
import { CanvasTopBar } from "@/components/canvas/canvas-top-bar";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeImage,
    type CanvasNodeMetadata,
    type CanvasShot,
    type CanvasNodeTypeId,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio } from "@/types/media";
import type { ReferenceVideo } from "@/types/media";

// Register built-in nodes in the shared registry once when the module loads.
registerBuiltinNodes();

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type ConnectionDropTarget = {
    nodeId: string | null;
    handle: ConnectionHandle | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    comfyInstanceId?: string;
    assistantGraphOnly?: boolean;
};

function sameCanvasHistoryEntry(left: CanvasHistoryEntry | null, right: CanvasHistoryEntry) {
    return Boolean(left && left.nodes === right.nodes && left.connections === right.connections && left.chatSessions === right.chatSessions && left.activeChatId === right.activeChatId && left.backgroundMode === right.backgroundMode && left.showImageInfo === right.showImageInfo && left.comfyInstanceId === right.comfyInstanceId);
}

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
};

const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
// Screen pixels of slack around the viewport when culling connections. An edge is then drawn
// slightly before it scrolls in, so the cull boundary does not flicker. Divided by viewport.k to
// become world units.
const CONNECTION_CULL_MARGIN = 64;
// Spelled out inline so Vite inlines it before Rollup runs, making every guarded branch provably
// dead in a normal build — the timing probes below must not exist outside a perf build.
const CANVAS_PERF_MODE = import.meta.env.MODE === "perf";
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

function isNativeArkVideo(config: typeof defaultConfig, modelOption: string) {
    return resolveModelChannel(config, modelOption)?.apiFormat === "volcengine_ark" && !resolveModelScript(config, modelOption);
}

function isResumableSeedanceProvider(provider?: string): provider is "volcengine_ark" | "router_local" {
    return provider === "volcengine_ark" || provider === "router_local";
}

function makeVideoGenerationRequest(config: typeof defaultConfig, prompt: string, modelOption: string, context: { referenceImages: ReferenceImage[]; referenceVideos: ReferenceVideo[]; referenceAudios: ReferenceAudio[] }, assignments?: CanvasNodeMetadata["videoReferences"], requireArkAssignments = isNativeArkVideo(config, modelOption)): VideoGenerationRequest {
    const mode = config.videoMode || "text_to_video";
    let references: VideoGenerationRequest["references"] = [
        ...context.referenceImages.map((item) => ({ id: item.id, kind: "image" as const, role: "reference_image" as const, dataUrl: item.dataUrl, storageKey: item.storageKey, mimeType: item.type, width: item.width, height: item.height })),
        ...context.referenceVideos.map((item) => ({ id: item.id, kind: "video" as const, role: "reference_video" as const, url: item.url, storageKey: item.storageKey, mimeType: item.type, bytes: item.bytes, durationMs: item.durationMs, width: item.width, height: item.height })),
        ...context.referenceAudios.map((item) => ({ id: item.id, kind: "audio" as const, role: "reference_audio" as const, url: item.url, storageKey: item.storageKey, mimeType: item.type, durationMs: item.durationMs, bytes: item.bytes })),
    ];
    if (requireArkAssignments) {
        if (mode === "text_to_video") assertSeedanceTextModeReferences(references, assignments);
        const byId = new Map(references.map((item) => [item.id, item]));
        references = resolveSeedanceInputAssignments(mode, references, assignments).flatMap((assignment) => {
            const input = byId.get(assignment.id);
            return input && assignment.role ? [{ ...input, role: assignment.role }] : [];
        });
    }
    return {
        modelOption,
        mode,
        prompt,
        references,
        durationSeconds: Number(config.videoSeconds) === -1 ? -1 : Number(config.videoSeconds) || 6,
        resolution: (config.vquality === "4k" ? "4k" : `${(config.vquality || "720").replace(/p$/i, "")}p`) as VideoGenerationRequest["resolution"],
        ratio: (config.videoRatio || "adaptive") as VideoGenerationRequest["ratio"],
        generateAudio: config.videoGenerateAudio !== "false",
        watermark: config.videoWatermark === "true",
        returnLastFrame: config.videoReturnLastFrame === "true",
    };
}

async function saveArkLastFrame(blob: Blob) {
    const image = await uploadImage(blob);
    return { storageKey: image.storageKey, url: image.url, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType };
}
export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    return <AtelierCanvasPage />;
}

function AtelierCanvasPage() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    const params = useParams<{ id: string }>();
    const navigate = useNavigate();
    const projectId = params.id || "";
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    // Marquee coalescing: pointermove only records the latest position, and one frame does the
    // intersect pass plus at most one selection update.
    const marqueeRafRef = useRef<number | null>(null);
    const marqueePointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
    const marqueeSelectionRef = useRef<Set<string> | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragCommitPendingRef = useRef(false);
    const committedDragPositionsRef = useRef<Map<string, Position> | null>(null);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        /** A video cover click starts playback without opening the node inspector. */
        suppressClickPanel: boolean;
        // Map, not an array: the per-frame update needs O(1) lookup per node, and the previous
        // `initialPositions.find(...)` inside the node loop was O(N x M) every frame.
        initialPositions: Map<string, { x: number; y: number }>;
        // Snapshotted at drag start so the frame loop never rebuilds or rescans the whole node list.
        movedNodes: CanvasNodeData[];
        reversedCandidateGroups: CanvasNodeData[];
        latestDelta: { dx: number; dy: number };
        lastDropTargetId: string | null;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        suppressClickPanel: false,
        initialPositions: new Map(),
        movedNodes: [],
        reversedCandidateGroups: [],
        latestDelta: { dx: 0, dy: 0 },
        lastDropTargetId: null,
    });
    useEffect(() => () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        clearCanvasDragPositionOverrides();
        dragCommitPendingRef.current = false;
        committedDragPositionsRef.current = null;
    }, []);

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const globalComfyInstanceId = useConfigStore((state) => state.config.comfyInstanceId);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const loadProjects = useCanvasStore((state) => state.loadProjects);
    const loadProject = useCanvasStore((state) => state.loadProject);
    const backendSaveError=useCanvasStore((state)=>state.error);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    // Select only the title, never the project object: `updateProject` builds a fresh project object
    // on every patch, and the persistence effect patches on every `nodes` change — i.e. every drag
    // frame. Selecting the object made this whole page render a second time per frame.
    const currentProjectTitle = useCanvasStore((state) => state.projects.find((project) => project.id === projectId)?.title);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const activeStoryEditorRef=useRef<string|null>(null);
    const [storySyncEpoch,setStorySyncEpoch]=useState(0);
    const [textVersionBusy,setTextVersionBusy]=useState(false);
    const [textVersionsNodeId,setTextVersionsNodeId]=useState<string|null>(null);
    useEffect(()=>{
        if(textVersionsNodeId&&!nodes.some(node=>node.id===textVersionsNodeId&&supportsTextVersions(node)))
            setTextVersionsNodeId(null);
    },[nodes,textVersionsNodeId]);
    const textVersionBusyRef=useRef(false);
    const pendingTextVersionRequest = useRef<{
        key:string; content?:string; id:string; revision?:number;
    } | null>(null);
    const [textVersions, setTextVersions] = useState<TextVersionSummary[]>([]);
    const [versionsLoading, setVersionsLoading] = useState(false);
    const [versionsLoadError, setVersionsLoadError] = useState(false);
    const [versionsRefresh, refreshVersions] = useState(0);
    const versionPath = useCallback((nodeId: string) =>
        `/api/v1/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}/text-versions`, [projectId]);
    useEffect(() => {
        setTextVersions([]);
        setVersionsLoadError(false);
        setVersionsLoading(Boolean(textVersionsNodeId));
        if (!textVersionsNodeId) return;
        const controller = new AbortController();
        const request = () => canvasApi<{versions:TextVersionSummary[]}>(versionPath(textVersionsNodeId), "GET", undefined, controller.signal);
        void request().catch(async error => {
            if (!(error instanceof CanvasApiError) || error.code !== "text_node_not_found" || controller.signal.aborted) throw error;
            await awaitCanvasStorePersistence(projectId);
            return request();
        }).then(
            result => { if (!controller.signal.aborted) setTextVersions(result.versions); },
            () => { if (!controller.signal.aborted) setVersionsLoadError(true); },
        ).finally(() => { if (!controller.signal.aborted) setVersionsLoading(false); });
        return () => controller.abort();
    }, [projectId, textVersionsNodeId, versionPath, versionsRefresh]);
    const loadTextVersion = useCallback(async (id: string, signal: AbortSignal) => {
        if (!textVersionsNodeId) throw Error("text_node_not_found");
        return (await canvasApi<{version:TextVersion}>(`${versionPath(textVersionsNodeId)}/${encodeURIComponent(id)}`, "GET", undefined, signal)).version;
    }, [textVersionsNodeId, versionPath]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [wheelZoomDirection, setWheelZoomDirection] = useState<WheelZoomDirection>("none");
    const [wheelRenderPressure, setWheelRenderPressure] = useState(false);
    const [isWheelZooming, setIsWheelZooming] = useState(false);
    const [isCanvasPanning, setIsCanvasPanning] = useState(false);
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("pan");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [devicePixelRatio, setDevicePixelRatio] = useState(() =>
        typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
            ? window.devicePixelRatio : 1,
    );
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [shotPanel, setShotPanel] = useState<{groupId?:string;shots:CanvasShot[]}|null>(null);
    const [shotChecks, setShotChecks] = useState<ShotCheck[]>([]);
    const [excludedShots,setExcludedShots] = useState(new Set<string>());
    const [shotBatch, setShotBatch] = useState<{id:string;groupId?:string;items:ShotBatchItem[]}|null>(null);
    const [shotBusy,setShotBusy] = useState(false);
    const shotOperation = useRef(false);
    const checkedShots = useRef(new Map<string,string>());
    const observedShotJobs=useRef(new Set<string>());
    const pendingShotConfirmation=useRef<{path:string;body:Record<string,unknown>}|null>(null);
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [jobHistoryOpen,setJobHistoryOpen]=useState(false);
    const [assistantOpen,setAssistantOpen]=useState(false);
    const [assistantEverOpened,setAssistantEverOpened]=useState(false);
    useEffect(()=>{if(assistantOpen)setAssistantEverOpened(true)},[assistantOpen]);
    useEffect(()=>setAssistantOpen(false),[projectId]);
    useEffect(()=>{
        const handler=(event:KeyboardEvent)=>{
            if(event.altKey&&!event.ctrlKey&&!event.metaKey&&event.key.toLowerCase()==="i"){
                event.preventDefault();setAssistantOpen(value=>!value);
            }
        };
        window.addEventListener("keydown",handler);
        return ()=>window.removeEventListener("keydown",handler);
    },[]);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [comfyInstanceId, setComfyInstanceId] = useState<string | undefined>(undefined);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    // Readiness belongs to the loaded project ID, not to the page instance:
    // switching projects must immediately invalidate the prior ready state.
    const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
    // Hydrating the backend graph recreates object/array references even when
    // no saved node/edge changes. The first render must not PATCH that identical
    // graph and invalidate already frozen Task/Comfy approvals on browser refresh.
    const initialGraphHydrationRef=useRef<{
        id:string;nodes:CanvasNodeData[];connections:CanvasConnection[];
        backgroundMode:CanvasBackgroundMode;showImageInfo:boolean;
        comfyInstanceId:string|undefined;skip:boolean
    }|null>(null);
    const projectLoaded = loadedProjectId === projectId;
    const [projectLoadError,setProjectLoadError]=useState<string|null>(null);
    const [projectLoadAttempt,setProjectLoadAttempt]=useState(0);
    const [backendComfyEnabled,setBackendComfyEnabled] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [editingNodeTitleId, setEditingNodeTitleId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [referencePicker, setReferencePicker] = useState<{nodeId:string; onImagePick?: (storageKey:string) => void} | null>(null);
    const referencePickerNodeId = referencePicker?.nodeId;
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [creativeWorkspaceNodeId,setCreativeWorkspaceNodeId]=useState<string|null>(null);
    const [creativeWorkspaceFocus,setCreativeWorkspaceFocus]=useState<DramaWorkspaceFocus>({});
    const creativeWorkspaceRequestRef=useRef(0);
    useEffect(()=>{creativeWorkspaceRequestRef.current++;setCreativeWorkspaceNodeId(null);setCreativeWorkspaceFocus({})},[projectId]);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [videoFrameNodeId, setVideoFrameNodeId] = useState<string | null>(null);
    const videoFrameIdentityRef = useRef<string | null>(null);
    const [audioTrimNodeId, setAudioTrimNodeId] = useState<string | null>(null);
    const audioTrimIdentityRef = useRef<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const maskEditSourceRef=useRef<{nodeId:string;imageId?:string;storageKey:string;content?:string}|null>(null);
    const [bboxInitialDimensions,setBboxInitialDimensions]=useState<ComfyMediaDimensions|undefined>();
    const bboxOpenRequest=useRef(0);
    const [bboxLayoutNodeId, setBboxLayoutNodeId] = useState<string | null>(null);
    const [bboxSourceImage,setBboxSourceImage]=useState<{dataUrl:string;width:number;height:number}|undefined>();
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [compareImages, setCompareImages] = useState<[{ src: string; title: string }, { src: string; title: string }] | null>(null);
    const [previewImageId, setPreviewImageId] = useState<string | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [expandedImageNodeIds, setExpandedImageNodeIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [edgeMotionNodeIds, setEdgeMotionNodeIds] = useState<ReadonlySet<string>>(() => new Set());
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
    const editingGestureActive = isNodeDragging || isNodeResizing || selectionBox !== null;
    useEffect(() => {
        setPreviewGenerationSuspended(editingGestureActive, "canvas-edit");
        return () => setPreviewGenerationSuspended(false, "canvas-edit");
    }, [editingGestureActive]);

    const nodesRef = useRef(nodes);
    const activeProjectIdRef = useRef(projectId);
    useEffect(()=>{
        activeProjectIdRef.current=projectId;
        textVersionBusyRef.current=false;
        pendingTextVersionRequest.current=null;
        setTextVersionBusy(false);setTextVersionsNodeId(null);
    },[projectId]);
    const pageMountedRef = useRef(true);
    useEffect(()=>{
        setCanvasComfyExecutionScope(projectId);
        setCanvasTextExecutionScope(projectId);
        return ()=>{
            setCanvasComfyExecutionScope(null);
            setCanvasTextExecutionScope(null);
        };
    },[projectId]);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    useEffect(() => {
        pageMountedRef.current = true;
        return () => { pageMountedRef.current = false; };
    }, []);
    const viewportRef = useRef(viewport);
    // One adjacency index per graph revision. Everything that used to scan `nodes`/`connections`
    // per item (id lookups, group children, resource references, generation inputs) reads from it.
    // Declared before the effects below so they can mirror it for the window-level gesture handlers.
    const graphIndex = useMemo(() => {
        if (!CANVAS_PERF_MODE) return buildCanvasGraphIndex(nodes, connections);
        const started = performance.now();
        const built = buildCanvasGraphIndex(nodes, connections);
        pipelineSink.addMs("graphIndexMs", performance.now() - started);
        pipelineSink.count("graphIndexNodes", nodes.length);
        return built;
    }, [nodes, connections]);
    // Generation/reference consumers do not need spatial positions. Preserve their graph snapshot
    // across pure drag/resize geometry updates, while retaining current node records for every
    // semantic field they do consume.
    const semanticInputNodesRef = useRef(nodes);
    const inputGraphNodes = reuseCanvasSemanticNodes(semanticInputNodesRef.current, nodes);
    semanticInputNodesRef.current = inputGraphNodes;
    const inputGraphIndex = useMemo(() => buildCanvasGraphIndex(inputGraphNodes, connections), [inputGraphNodes, connections]);
    const storySourceIndex=useMemo(()=>buildStoryTextSourceIndex(inputGraphNodes,connections),[inputGraphNodes,connections]);
    // A blank story can accept exactly one linked text source automatically.
    // Never replace an existing draft or a published version when links change.
    useEffect(()=>{
        if(!inputGraphNodes.some(node=>node.type==="drama:source"&&
            node.id!==activeStoryEditorRef.current&&
            (storySourceIndex.get(node.id)?.length??0)===1))return;
        setNodes(current=>importBlankStoryNodes(current,connections,activeStoryEditorRef.current));
    },[inputGraphNodes,connections,storySourceIndex,storySyncEpoch]);

    const graphIndexRef = useRef(graphIndex);
    const directorPanelNode = dialogNodeId && graphIndex.nodeById.get(dialogNodeId)?.type === CanvasNodeType.Director ? graphIndex.nodeById.get(dialogNodeId) : undefined;
    // Container rect cache. Screen-to-world conversion runs on every pointermove during drag,
    // marquee and connect-drag; measuring the container there forces a synchronous layout each
    // time. Kept fresh by the ResizeObserver effect and nulled on scroll (see that effect).
    const containerRectRef = useRef<DOMRect | null>(null);
    const viewportAnimRef = useRef<number | null>(null);
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => Promise<unknown>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());
    const comfyExecuteLocksRef = useRef(new Set<string>());
    const assistantExecuteLocksRef=useRef(new Set<string>());
    const sqliteJobWatchesRef=useRef(new Map<string,AbortController>());
    const monitorSqliteJobRef=useRef<(jobId:string,notifyOnMaterialization?:boolean)=>void>(()=>{});
    const sqliteGenerationJobsRef=useRef(new Map<string,string>());
    const sqliteModelSubmitLocksRef=useRef(new Set<string>());

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
            comfyInstanceId,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo, comfyInstanceId],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller !== controller) previous?.controller.abort();
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        return controller;
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller === controller) generationRequestsRef.current.delete(targetNodeId);
    }, []);

    const stopGenerationByRunningId = useCallback(
        (runningId: string) => {
            const affectedNodeIds = new Set<string>();
            generationRequestsRef.current.forEach((request) => {
                if (request.runningNodeId !== runningId) return;
                request.controller.abort();
                generationRequestsRef.current.delete(request.targetNodeId);
                affectedNodeIds.add(request.targetNodeId);
                affectedNodeIds.add(request.originNodeId);
            });
            setRunningNodeId((current) => (current === runningId ? null : current));
            if (!affectedNodeIds.size) return;
            setNodes((prev) =>
                prev.map((node) =>
                    affectedNodeIds.has(node.id) && node.metadata?.status === NODE_STATUS_LOADING
                        ? {
                              ...node,
                              metadata: {
                                  ...node.metadata,
                                  status: NODE_STATUS_IDLE,
                                  errorDetails: undefined,
                                  images: node.metadata.images?.map((image) => (image.status === NODE_STATUS_LOADING ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("common.requestCanceled") } : image)),
                              },
                          }
                        : node,
                ),
            );
        },
        [t],
    );

    const stopConfigGeneration = useCallback((nodeId:string,jobId?:string) => cancelCanvasNodeExecution(projectId,nodeId,
        jobId=>canvasApi<{cancelled:boolean;reason?:string}>("/api/v1/jobs/"+encodeURIComponent(jobId)+"/cancel","POST",{}),
        detail=>message.warning(detail),jobId?[jobId]:undefined),[projectId,message]);

    const confirmStopGeneration = useCallback(
        (nodeId: string) => {
            modal.confirm({
                title: t("canvas.projectPage.stopTitle"),
                content: t("canvas.projectPage.stopDescription"),
                okText: t("canvas.projectPage.stop"),
                cancelText: t("canvas.projectPage.continue"),
                okButtonProps: { danger: true },
                onOk: async () => {
                    const jobId=sqliteGenerationJobsRef.current.get(nodeId);
                    if(!jobId){stopGenerationByRunningId(nodeId);return}
                    try{
                        const result=await canvasApi<{cancelled:boolean;reason?:string}>(
                          "/api/v1/jobs/"+encodeURIComponent(jobId)+"/cancel","POST",{});
                        if(result.cancelled){
                            sqliteGenerationJobsRef.current.delete(nodeId);
                            setRunningNodeId(current=>current===nodeId?null:current);
                            message.success("任务已取消");
                        }else{
                            message.warning("无法取消已开始生成的云端任务："+(result.reason||"not_queued"));
                        }
                    }catch(error){message.error(error instanceof Error?error.message:String(error))}
                },
            });
        },
        [modal, stopGenerationByRunningId, t, message],
    );


    // An artifact can land server-side while a local autosave is in flight.
    // Keep the rendered canvas aligned with the graph returned from a save,
    // including any generated artifacts the local backend just appended.
    useEffect(()=>subscribeSavedCanvasGraph((id,graph)=>{
        if(id!==projectId||activeProjectIdRef.current!==projectId||
           !pageMountedRef.current)return;
        nodesRef.current=graph.nodes;connectionsRef.current=graph.connections;
        setNodes(graph.nodes);setConnections(graph.connections);
    }),[projectId]);

    // SQLite-only: connect in the background, never ask the user to sync.
    useEffect(()=>{if(!hydrated)void loadProjects().catch(()=>{});},[hydrated,loadProjects]);

    // Manual opt-in. Legacy local project remains authoritative until the
    // user connects and the backend's saved graph baseline matches.


    // SQLite-only Canvas: execution capability is discovered automatically.
    // No manual sync connection and no separate browser project revision.
    useEffect(()=>{
        if(!projectLoaded||!globalComfyInstanceId){setBackendComfyEnabled(false);return}
        let cancelled=false;
        const refresh=()=>void canvasApi<{autoDispatch:boolean;comfyInstanceIds:string[]}>(
            "/api/v1/execution/capabilities"
        ).then(capability=>{
            if(!cancelled)setBackendComfyEnabled(Boolean(
                capability.autoDispatch&&capability.comfyInstanceIds.includes(globalComfyInstanceId)
            ));
        }).catch(()=>{if(!cancelled)setBackendComfyEnabled(false)});
        refresh();
        window.addEventListener("atelier:comfy-instances-changed",refresh);
        window.addEventListener("focus",refresh);
        return ()=>{
            cancelled=true;
            window.removeEventListener("atelier:comfy-instances-changed",refresh);
            window.removeEventListener("focus",refresh);
        };
    },[projectLoaded,globalComfyInstanceId]);

    useEffect(()=>()=>{for(const watch of sqliteJobWatchesRef.current.values())watch.abort();
        sqliteJobWatchesRef.current.clear()},[projectId]);

    useEffect(() => {
        if (!hydrated) return;
        setLoadedProjectId(null);
        initialGraphHydrationRef.current=null;
        nodesRef.current = [];
        setProjectLoadError(null);
        connectionsRef.current = [];
        const restore = async () => {
            let project;
            try{project=await loadProject(projectId)}
            catch(error){
                if(!cancelled)setProjectLoadError(String(error));
                return; // Backend is mandatory; never load origin-local projects.
            }
            if(cancelled)return;
            const mergedAssets = mergeLegacyDramaAssets(project.nodes, project.connections);
            const mergedDrama = mergeLegacyDramaFirstFrames(mergedAssets.nodes, mergedAssets.connections);
            const resetNodes=resetInterruptedGeneration(mergedDrama.nodes);
            const restoredNodes = (await hydrateCanvasImages(resetNodes)).map(node => {
                if (node.type === "drama:source" && node.title === "原文") node = {...node, title: "故事"};
                return isInlineDramaNode(node.type) && node.width === 340 && node.height === 200
                    ? {...node, height: node.type === "drama:source" ? 340 : 400}
                    : node;
            });
            const restoredSessions = await hydrateAssistantImages(project.chatSessions || []);
            if (cancelled) return;
            const restoredConnections=reconcileComfyArtifactConnections(restoredNodes,mergedDrama.connections,nanoid);
            // Only a real interrupted-generation reset or invalid connection
            // repair should persist on first load. Image hydration and local
            // default-instance presentation are not user edits.
            const needsRecoverySave=mergedAssets.changed || mergedDrama.changed || initialHydrationNeedsGraphSave({
                persistedNodes:project.nodes,persistedConnections:project.connections,
                resetNodes,reconciledConnections:restoredConnections
            });
            const restoredInstance=resolveCanvasComfyInstance(project);
            initialGraphHydrationRef.current={id:projectId,nodes:restoredNodes,
                connections:restoredConnections,backgroundMode:project.backgroundMode,
                showImageInfo:project.showImageInfo||false,comfyInstanceId:restoredInstance,
                skip:!needsRecoverySave};
            nodesRef.current = restoredNodes;
            connectionsRef.current = restoredConnections;
            setNodes(restoredNodes);
            setConnections(restoredConnections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setComfyInstanceId(restoredInstance);
            setViewport(project.viewport);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: restoredConnections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
                comfyInstanceId: project.comfyInstanceId,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setLoadedProjectId(projectId);
        };
        void restore();
        let cancelled = false;
        return () => { cancelled = true; };
    }, [hydrated, loadProject, projectId,projectLoadAttempt]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (sameCanvasHistoryEntry(previous, next)) return;
        if (previous && sameCanvasHistoryEntry({...previous,chatSessions:next.chatSessions,activeChatId:next.activeChatId},next)) {
            lastHistoryRef.current=next;
            return;
        }

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo, comfyInstanceId]);

    // Independent persistence lanes: typing into chat must not write a 200-node
    // graph, and viewport movement must never advance the graph revision.
    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        const hydrated=initialGraphHydrationRef.current;
        if(hydrated?.id===projectId){
            initialGraphHydrationRef.current=null;
            if(hydrated.skip&&hydrated.nodes===nodes&&hydrated.connections===connections&&
                hydrated.backgroundMode===backgroundMode&&
                hydrated.showImageInfo===showImageInfo&&hydrated.comfyInstanceId===comfyInstanceId)
                return;
        }
        updateProject(projectId, { nodes, connections, backgroundMode, showImageInfo, comfyInstanceId });
    }, [backgroundMode, connections, nodes, projectId, projectLoaded, showImageInfo, comfyInstanceId, updateProject]);
    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        updateProject(projectId, { chatSessions, activeChatId });
    }, [activeChatId, chatSessions, projectId, projectLoaded, updateProject]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, updateProject, viewport]);

    useLayoutEffect(() => {
        activeProjectIdRef.current = projectId;
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        // Fast pan/wheel handlers maintain this ref every animation frame. Background result
        // renders can run between React viewport commits, so they must not restore an older prop.
        if (!isCanvasPanning && !isWheelZooming) viewportRef.current = viewport;
        graphIndexRef.current = graphIndex;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, graphIndex, connectingParams, connectionTargetNodeId, pendingConnectionCreate, isCanvasPanning, isWheelZooming]);

    useLayoutEffect(() => {
        if (!dragCommitPendingRef.current) return;
        const expected = committedDragPositionsRef.current;
        if (!expected) return;
        const currentById = new Map(nodes.map((node) => [node.id, node.position]));
        const committed = [...expected].every(([id, position]) => {
            const current = currentById.get(id);
            return current?.x === position.x && current.y === position.y;
        });
        if (!committed) return;
        clearCanvasDragPositionOverrides();
        committedDragPositionsRef.current = null;
        dragCommitPendingRef.current = false;
    }, [nodes]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    // Keyed on projectLoaded because the canvas is not in the tree until the project finishes
    // loading (see the early return near the end of this component): a mount-only effect would
    // always see a null ref, bail out, and leave `size` at its 1200x720 default forever. Every
    // size-based centering (fit, focusNode, the zoom slider, the minimap viewport rect) would then
    // measure against the wrong box and land off-centre toward the top-left. This must stay a
    // measurement-only effect: it runs after the project-load effect that restores
    // `project.viewport`, so setting a viewport here would clobber the saved one on every open.
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            containerRectRef.current = rect;
            setSize({ width: rect.width, height: rect.height });
            setDevicePixelRatio(Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);
        };
        // Scrolling an ancestor moves the container without changing its size, so the
        // ResizeObserver alone would not notice. Drop the cache and re-measure on the next read.
        const invalidateRect = () => {
            containerRectRef.current = null;
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        window.addEventListener("resize", updateSize);
        // Moving a browser between Windows monitors can change DPR without a
        // matching canvas resize. Listen to the current resolution media query.
        let resolutionMedia: MediaQueryList | null = null;
        const onResolutionChange = () => {
            updateSize();
            watchResolution();
        };
        const watchResolution = () => {
            resolutionMedia?.removeEventListener("change", onResolutionChange);
            if (!window.matchMedia) return;
            resolutionMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
            resolutionMedia.addEventListener("change", onResolutionChange);
        };
        watchResolution();
        window.addEventListener("scroll", invalidateRect, true);
        return () => {
            resizeObserver.disconnect();
            window.removeEventListener("resize", updateSize);
            resolutionMedia?.removeEventListener("change", onResolutionChange);
            window.removeEventListener("scroll", invalidateRect, true);
        };
    }, [projectLoaded]);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRectRef.current ?? containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, target: ConnectionHandle) => {
            if (current.nodeId === target.nodeId) return;
            const result = connectCanvasPortsByDrag(current, target, nodesRef.current, connectionsRef.current, nanoid);
            if (result.error === "duplicate") return;
            if (!result.connections) {
                message.warning(result.error === "multiple_sources_for_input" ? "当前输入端口不支持替换连接"
                    : result.error === "incompatible_port_type" ? "端口类型不匹配"
                    : result.error === "cycle" ? "工作流连接不能形成循环"
                    : result.error === "legacy_target_not_supported" ? "工作流输出只能连接到类型化工作流输入端口"
                    : t("canvas.projectPage.configConnection"));
                return;
            }
            // Revalidate against the latest queued graph; replacement is one atomic change.
            setConnections((prev) => connectCanvasPortsByDrag(current, target, nodesRef.current, prev, nanoid).connections ?? prev);
            setContextMenu(null);
        },
        [message, t],
    );

    const referenceConnectedNodeIds = useMemo(() => new Set(referencePickerNodeId
        ? buildNodeMentionReferencesFromIndex(graphIndex, referencePickerNodeId).map((reference) => reference.nodeId)
        : []), [graphIndex, referencePickerNodeId]);

    const startNodeReferenceSelection = useCallback((nodeId: string, onImagePick?: (storageKey:string) => void) => {
        setReferencePicker({nodeId,onImagePick});
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
        setToolbarNodeId(null);
        setContextMenu(null);
    }, []);

    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePicker?.onImagePick ? null : referencePickerNodeId);
        setReferencePicker(null);
    }, [referencePicker, referencePickerNodeId]);

    useEffect(() => {
        if (!referencePickerNodeId) return;
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") exitNodeReferenceSelection();
            if (["Escape", "Delete", "Backspace", "Enter"].includes(event.key)) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        };
        window.addEventListener("keydown", handleKey, true);
        return () => window.removeEventListener("keydown", handleKey, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    const buildConnectionCandidate = useCallback(
        (type: ConnectionCreateType, position: Position) => {
            const metadata = type === CanvasNodeType.Config ? { ...(!effectiveConfig.comfyWorkflowDefaults?.image?{model:effectiveConfig.imageModel||effectiveConfig.model}:{}), size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count) } : undefined;
            return createCanvasNode(type, position, metadata);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, effectiveConfig.comfyWorkflowDefaults?.image],
    );
    const connectionCreateMenu = useMemo(() => {
        if (!pendingConnectionCreate) return null;
        const { connection, position } = pendingConnectionCreate;
        const error = connectionCreateOriginError(connection, nodes, connections);
        return {
            occupied: error === "multiple_sources_for_input",
            candidates: error ? [] : connectionCreateTypes.filter((type) =>
                !!prepareCanvasCreationConnection(connection, buildConnectionCandidate(type, position), nodes, connections).connection),
        };
    }, [pendingConnectionCreate, nodes, connections, buildConnectionCandidate]);

    const createConnectedNode = useCallback(
        (type: ConnectionCreateType, pending: PendingConnectionCreate) => {
            const newNode = buildConnectionCandidate(type, pending.position);
            const resolved = prepareCanvasCreationConnection(pending.connection, newNode, nodesRef.current, connectionsRef.current);
            if (!resolved.connection) {
                message.warning(t(resolved.error === "multiple_sources_for_input"
                    ? "canvas.createMenu.disconnectFirst"
                    : "canvas.createMenu.noCompatibleNodes"));
                return;
            }
            const nextNodes = [...nodesRef.current, newNode];
            const nextConnections = [...connectionsRef.current, { id: nanoid(), ...resolved.connection }];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [buildConnectionCandidate, message, setConnecting, t],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestHandle: ConnectionHandle | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            // Backwards so the first node in document order wins among equal priorities, matching
            // the previous `[...nodes].reverse().forEach` with a strict `<` comparison. Walking the
            // array in place also avoids allocating a reversed copy on every mousemove.
            const allNodes = nodesRef.current;
            const nodeById = graphIndexRef.current.nodeById;
            for (let i = allNodes.length - 1; i >= 0; i -= 1) {
                const node = allNodes[i];
                const candidate = pickCanvasDropHandle(node, current, world.y);
                const anchor = getConnectionTargetAnchor(node, current, candidate?.portId);
                const dx = world.x - anchor.x;
                const dy = world.y - anchor.y;
                const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                if (!hitsHandle && !hitsInside && !hitsExpanded) continue;
                isNearNode = true;
                if (!candidate || node.id === current.nodeId || !normalizeConnectionFromIndex(nodeById, current.nodeId, node.id, current.handleType)) continue;

                const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                if (priority < bestPriority) {
                    bestNodeId = node.id;
                    bestHandle = candidate;
                    bestPriority = priority;
                }
            }

            return { nodeId: bestNodeId, handle: bestHandle, isNearNode };
        },
        [screenToCanvas],
    );

    // Returning the previous list by reference lets memoized node/edge layers
    // skip reconciliation while the viewport transform moves unchanged items.
    const visibleNodesCacheRef = useRef<CanvasNodeData[]>([]);
    const visibleConnectionsCacheRef = useRef<CanvasConnection[]>([]);

    const visibleNodes = useMemo(() => {
        // Keep a constant 280 CSS px of temporary geometry around the viewport.
        // The world transform fast-pan path can move between React commits at any
        // zoom, so a fixed world-space margin collapsed to almost nothing when k < 1.
        const padding = 280 / viewport.k;
        // `size` is kept current by the ResizeObserver below. Measuring the container here instead
        // would force a synchronous layout on every pan/zoom frame.
        const viewLeft = -viewport.x / viewport.k - padding;
        const viewTop = -viewport.y / viewport.k - padding;
        const viewRight = viewLeft + size.width / viewport.k + padding * 2;
        const viewBottom = viewTop + size.height / viewport.k + padding * 2;

        const started = CANVAS_PERF_MODE ? performance.now() : 0;
        const filtered = nodes.filter((node) => node.position.x + node.width > viewLeft && node.position.x < viewRight && node.position.y + node.height > viewTop && node.position.y < viewBottom);
        if (CANVAS_PERF_MODE) {
            pipelineSink.addMs("visibleNodesMs", performance.now() - started);
            pipelineSink.count("visibleNodesCount", filtered.length);
        }
        const stable = reuseCanvasVisibleList(visibleNodesCacheRef.current, filtered);
        visibleNodesCacheRef.current = stable;
        return stable;
    }, [nodes, size.height, size.width, viewport.k, viewport.x, viewport.y]);

    const nodeById = graphIndex.nodeById;
    const assistantSelectedNodes=useMemo(()=>[...selectedNodeIds].map(id=>inputGraphIndex.nodeById.get(id))
        .filter((node):node is CanvasNodeData=>Boolean(node)).map(node=>({id:node.id,title:node.title,type:node.type})),
        [selectedNodeIds,inputGraphIndex]);
    // @ candidates cover the canvas, independently of the selected-node context.
    const getAssistantResourceReferences=useCallback(()=>
        buildAssistantResourceReferences(nodes),[nodes]);
    const getAssistantContext=useCallback((ids:string[],scope:AssistantContextScope)=>
        buildCanvasAssistantContext({projectTitle:currentProjectTitle||"未命名画布",nodes:nodesRef.current,
            connections:connectionsRef.current,nodeIds:ids,scope,config:effectiveConfig}),[currentProjectTitle,effectiveConfig]);
    const getAssistantWorkflowTemplates=useCallback(async(
        ids:string[],signal:AbortSignal
    )=>{
        const templates=new Map<string,ComfyWorkflowTemplate>();
        const descriptions:string[]=[];
        for(const id of [...new Set(ids)].slice(0,12)){
            if(signal.aborted)throw new DOMException("Aborted","AbortError");
            const node=nodesRef.current.find(candidate=>candidate.id===id);
            if(!node)continue;
            const regular=node.type===COMFY_WORKFLOW_MOCK_TYPE?node.metadata?.comfyWorkflow:undefined;
            const active=regular?null:assistantWorkflowBinding(node,effectiveConfig);
            const templateId=regular?.templateId??active?.binding.templateId;
            const revision=regular?.templateRevision??active?.binding.templateRevision;
            if(!templateId||!revision)continue;
            const template=await getComfyTemplate(templateId,revision);
            if(signal.aborted)throw new DOMException("Aborted","AbortError");
            if(!template)throw Error("节点 "+id+" 绑定的工作流预设版本不存在");
            templates.set(id,template);
            if(regular){
                descriptions.push(assistantComfyWorkflowScalarContext(node,template,connectionsRef.current));
                descriptions.push(assistantWorkflowPortContext(node,template,nodesRef.current,connectionsRef.current));
            }else descriptions.push(assistantWorkflowTemplateContext(node,effectiveConfig,template));        }
        return {templates,context:descriptions.filter(Boolean).join("\n\n").slice(0,6600)};
    },[effectiveConfig]);
    const applyAssistantGraphActions=useCallback((actions:unknown,stage:AssistantCanvasStage,refs?:ReadonlyMap<string,string>,workflowTemplates?:ReadonlyMap<string,ComfyWorkflowTemplate>)=>{
        if(!projectLoaded||activeProjectIdRef.current!==projectId)throw Error("画布尚未加载完成，操作未执行。");
        const before=nodesRef.current;
        // Validate every operation against the current graph before committing either state.
        const result=applyAssistantCanvasActions({nodes:before,connections:connectionsRef.current},
            actions,stage,getCanvasCenter(),refs,effectiveConfig,workflowTemplates);
        if(result.applied){
            nodesRef.current=result.nodes;
            connectionsRef.current=result.connections;
            setNodes(result.nodes);
            setConnections(result.connections);
            if(stage==="safe"&&result.createdNodeIds.length){
                setSelectedNodeIds(new Set(assistantCreatedSelection(result)));                setSelectedConnectionId(null);
            }
            if(stage==="dangerous"){
                const kept=new Set(result.nodes.map(node=>node.id));
                const removed=new Set(before.filter(node=>!kept.has(node.id)).map(node=>node.id));
                if(removed.size){
                    setSelectedNodeIds(ids=>new Set([...ids].filter(id=>!removed.has(id))));
                    setSelectedConnectionId(null);
                    setHoveredNodeId(id=>id&&removed.has(id)?null:id);
                    setToolbarNodeId(id=>id&&removed.has(id)?null:id);
                    setDialogNodeId(id=>id&&removed.has(id)?null:id);
                    cleanupCanvasFiles({projectId,nodes:result.nodes,chatSessions});
                }
            }
        }
        return {applied:result.applied,refs:result.refs};
    },[projectLoaded,projectId,getCanvasCenter,cleanupCanvasFiles,chatSessions,effectiveConfig]);
    // Simulate both halves against one frozen graph, then publish one final
    // graph. This prevents a mixed safe/dangerous batch from partially writing.
    const freezeAssistantEdit=useCallback((selectedNodeIds:string[],explicitNodeIds:string[],fullGraphGrant:boolean)=>{
        const graph={nodes:nodesRef.current,connections:connectionsRef.current};
        const context=freezeCanvasEditContext(graph,{projectId,projectRevision:savedCanvasGraphRevision(projectId),selectedNodeIds,selectedConnectionId:selectedConnectionId??undefined,
            explicitReferences:explicitNodeIds.map(nodeId=>({nodeId})),fullGraphGrant});
        const assertCurrent=()=>{
            if(!pageMountedRef.current||activeProjectIdRef.current!==projectId)throw Error("画布项目已切换，请重新生成提案。");
            assertCanvasEditCurrent({nodes:nodesRef.current,connections:connectionsRef.current},context);
        };
        return {context,assertCurrent};
    },[projectId,selectedConnectionId]);
    const prepareAssistantGraphBatch=useCallback((raw:unknown,workflowTemplates:ReadonlyMap<string,ComfyWorkflowTemplate>|undefined,
        frozen:{context:FrozenCanvasEditContext;assertCurrent:()=>void},taskPreview?:AssistantTaskGraphPreview)=>{
        frozen.assertCurrent();
        const actions=parseAssistantCanvasActions(raw);
        const before={nodes:nodesRef.current,connections:connectionsRef.current};
        if(taskPreview)return {...describeCanvasEdit(before,applyTaskEditPreview(before,taskPreview),actions,frozen.context),
            commit:()=>{throw Error("Task 预览必须由服务端事务提交。");}};
        const center=getCanvasCenter();
        const safe=applyAssistantCanvasActions(before,actions,"safe",center,undefined,effectiveConfig,workflowTemplates);
        const result=applyAssistantCanvasActions(safe,actions,"dangerous",center,safe.refs,effectiveConfig,workflowTemplates);
        const diff=describeCanvasEdit(before,result,actions,frozen.context);
        return {...diff,commit:()=>{
            frozen.assertCurrent();
            const applied=safe.applied+result.applied;
            if(applied){
                const previous={...createHistoryEntry(),...before};
                if(historyCommitTimerRef.current){clearTimeout(historyCommitTimerRef.current);historyCommitTimerRef.current=null;}
                const baseline=lastHistoryRef.current;
                const past=[...historyRef.current.past];
                if(baseline&&!sameCanvasHistoryEntry(baseline,previous))past.push(baseline);
                historyRef.current={past:[...past,{...previous,assistantGraphOnly:true}].slice(-50),future:[]};
                lastHistoryRef.current={...previous,nodes:result.nodes,connections:result.connections};
                setHistoryState({canUndo:true,canRedo:false});
                nodesRef.current=result.nodes;connectionsRef.current=result.connections;
                setNodes(result.nodes);setConnections(result.connections);
                if(safe.createdNodeIds.length)setSelectedNodeIds(new Set(assistantCreatedSelection({...result,createdNodeIds:safe.createdNodeIds})));
                else {const kept=new Set(result.nodes.map(node=>node.id));setSelectedNodeIds(ids=>new Set([...ids].filter(id=>kept.has(id))));}
                setSelectedConnectionId(null);
            }
            return {applied,refs:result.refs};
        }};
    },[getCanvasCenter,effectiveConfig,createHistoryEntry]);
    // The toolbar follows a single selected node selected by click, creation, marquee, or keyboard.    // It stays hidden for multi-selection and while isNodeDragging is true.
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = (toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const textVersionsNode=textVersionsNodeId?nodeById.get(textVersionsNodeId)??null:null;
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const videoFrameNode = videoFrameNodeId ? nodeById.get(videoFrameNodeId) || null : null;
    const audioTrimNode = audioTrimNodeId ? nodeById.get(audioTrimNodeId) || null : null;
    useLayoutEffect(() => {
        if (!videoFrameNodeId) return;
        const identity = videoFrameNode ? `${projectId}:${videoFrameNode.id}:${videoFrameNode.metadata?.storageKey || ""}:${videoFrameNode.metadata?.content || ""}` : null;
        if (identity !== videoFrameIdentityRef.current) setVideoFrameNodeId(null);
    }, [projectId, videoFrameNodeId, videoFrameNode]);
    useLayoutEffect(() => {
        if (!audioTrimNodeId) return;
        const identity = audioTrimNode ? `${projectId}:${audioTrimNode.id}:${audioTrimNode.metadata?.storageKey || ""}:${audioTrimNode.metadata?.content || ""}` : null;
        if (identity !== audioTrimIdentityRef.current) setAudioTrimNodeId(null);
    }, [projectId, audioTrimNodeId, audioTrimNode]);
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const editedMask=maskEditNode&&maskEditSourceRef.current?.nodeId===maskEditNode.id?
        resolveCanvasImageMask(maskEditNode,maskEditSourceRef.current.imageId):undefined;
    const bboxLayoutNode = bboxLayoutNodeId ? nodeById.get(bboxLayoutNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const previewContent = previewImageId ? previewNode?.metadata?.images?.find((image) => image.id === previewImageId)?.content : previewNode?.metadata?.content;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const canGroupSelectedNodes = hasMultipleSelectedNodes &&
        [...selectedNodeIds].every((id) => {
            const node = nodeById.get(id);
            return node !== undefined && node.type !== CanvasNodeType.Group;
        });
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const groupChildCountById = graphIndex.groupChildCountById;
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        nodeIds.add(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            nodeIds.add(connection.fromNodeId);
            nodeIds.add(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections]);

    // Only rendering is culled. `connections` stays the source of truth for references, generation
    // inputs and group logic, so an off-screen edge is still fully functional.
    const visibleConnections = useMemo(() => {
        const started = CANVAS_PERF_MODE ? performance.now() : 0;
        const culled = cullConnections(connections, nodeById, worldViewRect(viewport, size), {
            margin: CONNECTION_CULL_MARGIN / viewport.k,
            // Keep the selected edge so its inline disconnect button cannot vanish under the user.
            keepIds: selectedConnectionId ? new Set([selectedConnectionId]) : undefined,
        });
        if (CANVAS_PERF_MODE) {
            pipelineSink.addMs("visibleConnectionsMs", performance.now() - started);
            pipelineSink.count("visibleConnectionsCount", culled.length);
        }
        const stable = reuseCanvasVisibleList(visibleConnectionsCacheRef.current, culled);
        visibleConnectionsCacheRef.current = stable;
        return stable;
    }, [connections, nodeById, selectedConnectionId, size, viewport]);

    // Resource references and generation inputs used to be precomputed here for every node on every
    // change, which was O(N x (N + E)) and re-ran on every drag frame. They are now derived per node
    // by the panel components that show them (see canvas-graph-context.tsx).

    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          ...(!effectiveConfig.comfyWorkflowDefaults?.image?{model:effectiveConfig.imageModel||effectiveConfig.model}:{}),
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                      }
                    : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // Display-only plugin nodes with hidePanel do not open a panel; custom Panels require autoOpenPanel on creation.
            // Plugin nodes declaring useBuiltinPanel open the built-in generation panel on creation, like image nodes.
            // Built-in image, video, and config nodes retain their existing open-on-create behavior.
            const wantsPanel = definition?.hidePanel ? false : definition?.autoOpenPanel || definition?.useBuiltinPanel ? true : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, getCanvasCenter],
    );

    const groupSelectedNodes = useCallback(() => {
        const selected = selectedNodeIdsRef.current;
        if (selected.size < 2) return false;
        const template = createCanvasNode(CanvasNodeType.Group, { x: 0, y: 0 });
        const result = groupSelectedCanvasNodes(nodesRef.current, selected, template);
        if (!result) return false;

        setNodes(result.nodes);
        setSelectedNodeIds(new Set([result.group.id]));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
        return true;
    }, []);

    const isVideoShotNode=(node:CanvasNodeData)=>node.type===CanvasNodeType.Video||
        node.type===CanvasNodeType.Config&&node.metadata?.generationMode==="video";
    const isShotNode=(node:CanvasNodeData)=>isVideoShotNode(node)||node.type===COMFY_WORKFLOW_MOCK_TYPE;
    const selectedShots=(onlyVideo=false)=>nodesRef.current
        .filter(node=>selectedNodeIdsRef.current.has(node.id)&&(!onlyVideo||isShotNode(node)))
        .sort((a,b)=>a.position.y-b.position.y||a.position.x-b.position.x||a.id.localeCompare(b.id))
        .map((node):CanvasShot=>({shotId:nanoid(),generationNodeId:node.id,mode:"independent"}));
    const openShotPanel=(value:NonNullable<typeof shotPanel>)=>{
        checkedShots.current.clear();setShotChecks([]);setShotBatch(null);setExcludedShots(new Set());setShotPanel(value);
    };
    const createShotGroup=async(explicitNodeIds?:string[])=>{
        if(explicitNodeIds&&new Set(explicitNodeIds).size!==explicitNodeIds.length)
            throw Error("不能重复选择同一镜头配置");
        const candidates:CanvasShot[]=explicitNodeIds?
            explicitNodeIds.map(generationNodeId=>({shotId:nanoid(),generationNodeId,mode:"independent"})):
            selectedShots(true);
        if(explicitNodeIds&&candidates.some(shot=>!nodesRef.current.some(node=>
            node.id===shot.generationNodeId&&isVideoShotNode(node))))
            throw Error("选中的视频配置不存在或不是视频生成节点");
        const supported=await Promise.all(candidates.map(async shot=>{
            const node=nodesRef.current.find(item=>item.id===shot.generationNodeId);
            if(node&&isVideoShotNode(node))return shot;
            const binding=node?.metadata?.comfyWorkflow;
            const template=binding&&await getComfyTemplate(binding.templateId,binding.templateRevision);
            return template?.ports.some(port=>port.direction==="source"&&port.capture?.kind==="video"&&port.capture.adapterId)?shot:null;
        }));
        if(activeProjectIdRef.current!==projectId||!pageMountedRef.current)return false;
        const shots=supported.filter((shot):shot is CanvasShot=>shot!==null);
        if(explicitNodeIds&&shots.length!==explicitNodeIds.length)return false;
        if(shots.length<2){if(!explicitNodeIds)message.warning("请选择至少两个视频生成节点");return false;}
        const template=createCanvasNode(CanvasNodeType.Group,{x:0,y:0});
        const group={...template,title:"镜头组",metadata:{...template.metadata,shotGroup:{shots}}};
        const result=groupSelectedCanvasNodes(nodesRef.current,new Set(shots.map(shot=>shot.generationNodeId)),group);
        if(!result){if(!explicitNodeIds)message.warning("无法将所选节点编入镜头组");return false;}
        setNodes(result.nodes);setSelectedNodeIds(new Set([result.group.id]));setSelectedConnectionId(null);
        setDialogNodeId(null);
        openShotPanel({groupId:result.group.id,shots:[]});
        return true;
    };

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return next.map((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    return node;
                });
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setExpandedImageNodeIds((current) => new Set([...current].filter((nodeId) => !allIds.has(nodeId))));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    // Stable identities so memoized ConnectionPath instances bail out when only one edge changes.
    const handleConnectionSelect = useCallback((connectionId: string) => {
        setSelectedConnectionId(connectionId);
        setSelectedNodeIds(new Set());
        setContextMenu(null);
    }, []);

    const handleConnectionContextMenu = useCallback((event: ReactMouseEvent<SVGPathElement>, connectionId: string) => {
        setSelectedConnectionId(connectionId);
        setSelectedNodeIds(new Set());
        setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId });
    }, []);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string) => {
        const selected = selectedNodeIdsRef.current;
        const targetIds = selected.has(nodeId) ? selected : new Set([nodeId]);
        const sources = nodesRef.current.filter((node) => targetIds.has(node.id));
        if (!sources.length) return;

        const idMap = new Map(sources.map((node) => [node.id, `${node.type}-${crypto.randomUUID()}`]));
        const copies: CanvasNodeData[] = sources.map((source) => ({
            ...source,
            id: idMap.get(source.id)!,
            title: `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
            metadata: source.metadata ? {
                ...source.metadata,
                ...(source.metadata.groupId ? { groupId: idMap.get(source.metadata.groupId) ?? source.metadata.groupId } : {}),
                ...(source.metadata.shotGroup?{shotGroup:{shots:source.metadata.shotGroup.shots.flatMap(shot=>{
                    const generationNodeId=idMap.get(shot.generationNodeId);
                    return generationNodeId?[{...shot,shotId:nanoid(),generationNodeId}]:[];
                })}}:{}),
            } : undefined,
        }));
        const copiedConnections = connectionsRef.current.flatMap((connection) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            return fromNodeId && toNodeId ? [{ ...connection, id: `conn-${crypto.randomUUID()}`, fromNodeId, toNodeId }] : [];
        });

        setNodes((prev) => [...prev, ...copies]);
        setConnections((prev) => [...prev, ...copiedConnections]);
        setSelectedNodeIds(new Set(copies.map((node) => node.id)));
        setSelectedConnectionId(null);
        setDialogNodeId(copies.length === 1 && copies[0].type !== CanvasNodeType.Group ? copies[0].id : null);
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => selectedIds.has(connection.fromNodeId) && selectedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            };
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            const shotGroup=node.metadata?.shotGroup;
            if (!groupId&&!shotGroup) return node;
            return { ...node, metadata: { ...node.metadata, ...(groupId?{groupId:idMap.get(groupId)}:{}),
                ...(shotGroup?{shotGroup:{shots:shotGroup.shots.flatMap(shot=>{
                    const generationNodeId=idMap.get(shot.generationNodeId);
                    return generationNodeId?[{...shot,shotId:nanoid(),generationNodeId}]:[];
                })}}:{}) } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            if (!fromNodeId || !toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId,
                    toNodeId,
                },
            ];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const cancelViewportAnimation = useCallback(() => {
        if (viewportAnimRef.current) cancelAnimationFrame(viewportAnimRef.current);
        viewportAnimRef.current = null;
    }, []);

    // Shared 450ms ease-out tween. Fit and focus share one rAF handle, so starting either one
    // cancels the other instead of the two fighting over the transform.
    const animateViewport = useCallback(
        (target: ViewportTransform) => {
            cancelViewportAnimation();
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const t = easeOutCubic(Math.min((now - startTime) / duration, 1));
                setViewport(previous=>preserveValidCanvasViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t },previous));
                viewportAnimRef.current = t < 1 ? requestAnimationFrame(step) : null;
            };
            viewportAnimRef.current = requestAnimationFrame(step);
        },
        [cancelViewportAnimation],
    );

    const handleViewportChange = useCallback(
        (next: ViewportTransform) => {
            // A user-driven pan/zoom has to win over an in-flight animation: wheel zoom and the
            // minimap derive their next transform from the committed viewport, so letting the rAF
            // keep writing would pull the canvas back to a stale target on the following frame.
            cancelViewportAnimation();
            setViewport(previous=>preserveValidCanvasViewport(next,previous));
            setContextMenu(null);
        },
        [cancelViewportAnimation],
    );
    const handleViewportFrameChange = useCallback((next: ViewportTransform) => {
        // Keep hit testing and coordinate conversion aligned with the directly transformed
        // world between the throttled React geometry commits of a fast pan.
        viewportRef.current = next;
    }, []);

    const fitViewport = useCallback(() => {
        setContextMenu(null);
        animateViewport(fitViewportToNodes(nodesRef.current, size));
    }, [animateViewport, size.height, size.width]);

    const focusSelectedNodes = useCallback(() => {
        const target = focusSelectionViewport(nodesRef.current, selectedNodeIdsRef.current, size);
        if (!target) return false;
        animateViewport(target);
        return true;
    }, [animateViewport, size.height, size.width]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            animateViewport(target);
        },
        [animateViewport, size.height, size.width],
    );

    useEffect(() => () => void (viewportAnimRef.current && cancelAnimationFrame(viewportAnimRef.current)), []);

    const setZoomScale = useCallback(
        (scale: number) => {
            cancelViewportAnimation();
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => preserveValidCanvasViewport({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            },prev));
            setContextMenu(null);
        },
        [cancelViewportAnimation, size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        setNodes(entry.nodes);
        setConnections(entry.connections);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setComfyInstanceId(entry.comfyInstanceId);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setTimeout(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push({...current,assistantGraphOnly:previous.assistantGraphOnly});
        applyHistory(previous.assistantGraphOnly?{...createHistoryEntry(),nodes:previous.nodes,connections:previous.connections}:previous);
    }, [applyHistory,createHistoryEntry]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push({...current,assistantGraphOnly:next.assistantGraphOnly});
        applyHistory(next.assistantGraphOnly?{...createHistoryEntry(),nodes:next.nodes,connections:next.connections}:next);
    }, [applyHistory,createHistoryEntry]);

    const createAndOpenProject = useCallback(async () => {
        try{
            await awaitCanvasStorePersistence();
            const id=await createProject(t("canvas.defaultTitle",{count:useCanvasStore.getState().projects.length+1}));
            navigate("/canvas/"+id);
        }catch(error){message.error("项目创建失败："+String(error))}
    },[createProject,message,navigate,t]);

    const deleteCurrentProject = useCallback(async () => {
        try{await deleteProjects([projectId]);navigate("/canvas")}
        catch(error){message.error("项目删除失败："+String(error))}
    },[deleteProjects,message,navigate,projectId]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error(t("canvas.projectPage.notFound"));
        // Commit the latest in-memory canvas (including the debounced viewport)
        // before the backend packages the authoritative SQLite/CAS project.
        // Do not await before exportSqliteCanvasProject: showSaveFilePicker needs
        // the original menu click's user activation.
        const hide = message.loading(t("canvas.projectPage.exporting"), 0);
        try {
            updateProject(projectId, {
                nodes: nodesRef.current, connections: connectionsRef.current,
                chatSessions, activeChatId, backgroundMode, showImageInfo,
                comfyInstanceId, viewport: viewportRef.current,
            });
            await exportSqliteCanvasProject(project.id, project.title || t("canvas.title"));
            message.success(t("canvas.projectPage.exported"));
        } catch (error) {
            if (error instanceof Error && error.name === "AbortError") return;
            console.error("Canvas archive export failed", error);
            message.error("项目归档导出失败：" + (error instanceof Error ? error.message : String(error)));
        } finally {
            hide();
        }
    }, [message, projectId, t, updateProject, chatSessions, activeChatId, backgroundMode, showImageInfo, comfyInstanceId]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            // Fresh gesture: let the first frame's result through the change guard.
            marqueeSelectionRef.current = null;
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // Selection-only logic shared by the bubbling drag entry point and outer capture handler.
    // Returns the single target ID after the click, or null for multi-selection or deselection, to sync the toolbar.
    const selectNodeByEvent = useCallback((event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        setDialogNodeId((current) => current && nextSelected.has(current) ? current : null);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    // Capture-phase selection lets any inner element, including textarea or iframe, select the node and show its toolbar.
    // It only selects; body onMouseDown still starts dragging, so text selection inside editors does not drag the node.
    // Cache the capture result for the following bubbling drag handler to avoid applying shift-selection twice.
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        // A frame from a previous gesture must never apply against the new drag state.
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        // Capture already selected the node; this only starts dragging, with a fallback selection if capture did not run.
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const dragIds = new Set(nextSelected);
        // Dragging a group takes its children along. Reads the adjacency index instead of rescanning
        // every node once per selected group, which was O(N^2) for a group drag.
        const index = graphIndexRef.current;
        nextSelected.forEach((id) => {
            if (index.nodeById.get(id)?.type !== CanvasNodeType.Group) return;
            for (const child of index.groupChildrenByGroupId.get(id) ?? []) dragIds.add(child.id);
        });
        setEdgeMotionNodeIds(dragIds);
        dragCommitPendingRef.current = false;
        committedDragPositionsRef.current = null;
        clearCanvasDragPositionOverrides();

        const movedNodes = currentNodes.filter((node) => dragIds.has(node.id));
        const initialPositions = new Map<string, { x: number; y: number }>();
        for (const node of movedNodes) initialPositions.set(node.id, { x: node.position.x, y: node.position.y });

        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            suppressClickPanel: Boolean((event.target as HTMLElement).closest?.("[data-canvas-video-cover]")),
            initialPositions,
            movedNodes,
            // Snapshotted once. Candidates are in reverse array order so the frame loop can take the
            // first hit, matching `findGroupDropTarget`'s "last group in document order wins".
            reversedCandidateGroups: currentNodes.filter((node) => node.type === CanvasNodeType.Group && !dragIds.has(node.id)).reverse(),
            latestDelta: { dx: 0, dy: 0 },
            lastDropTargetId: null,
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        // Cleared only if this call actually owns a drag. Resize now sets the same flag, and a window
        // mouseup during a resize lands here too — clearing unconditionally would end the resize's
        // transaction early. Drag start always sets `isDraggingNode` before any move can reach here,
        // so scoping the clear to that cannot strand the flag.
        const wasDragging = dragRef.current.isDraggingNode;
        if (wasDragging) historyPausedRef.current = false;
        if (!wasDragging) return;

        const drag = dragRef.current;
        const currentViewport = viewportRef.current;
        const finalDelta = resolveCanvasDragFinishDelta(
            { x: drag.startX, y: drag.startY },
            clientX == null || clientY == null ? null : { x: clientX, y: clientY },
            { x: drag.latestDelta.dx, y: drag.latestDelta.dy },
            currentViewport.k,
        );
        const { x: dx, y: dy } = finalDelta;
        if (clientX != null && clientY != null) {
            if (Math.abs(clientX - drag.startX) > 3 || Math.abs(clientY - drag.startY) > 3) drag.hasMoved = true;
            drag.latestDelta = { dx, dy };
        }

        const wasClick = !drag.hasMoved && !drag.suppressClickPanel && drag.movedNodes.length === 1;
        const clickedNodeId = drag.movedNodes[0]?.id;
        const initialPositions = drag.initialPositions;

        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        setEdgeMotionNodeIds(new Set());
        setDropTargetGroupId(null);
        if (drag.hasMoved) {
            const movedIds = new Set(initialPositions.keys());
            setCanvasDragPositionOverrides(new Map([...movedIds].map((id) => [id, { x: dx, y: dy }])));
            dragCommitPendingRef.current = true;
            committedDragPositionsRef.current = null;
            setNodes((prev) => {
                const moved = applyCanvasDragDelta(prev, initialPositions, { x: dx, y: dy });
                const targetGroup = findGroupDropTarget(movedIds, moved);
                const finalized = targetGroup ? snapNodesIntoGroup(movedIds, moved, targetGroup) : moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    if (node.metadata?.groupId === groupId) return node;
                    return { ...node, metadata: { ...node.metadata, groupId } };
                });
                committedDragPositionsRef.current = new Map(finalized.filter((node) => movedIds.has(node.id)).map((node) => [node.id, node.position]));
                return finalized;
            });
        } else {
            clearCanvasDragPositionOverrides();
            dragCommitPendingRef.current = false;
            committedDragPositionsRef.current = null;
        }

        drag.isDraggingNode = false;
        drag.hasMoved = false;
        drag.initialPositions = new Map();
        drag.suppressClickPanel = false;
        drag.movedNodes = [];
        drag.reversedCandidateGroups = [];
        drag.lastDropTargetId = null;
        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
            if (clickedDefinition?.hidePanel) {
                // Clicking a display-only plugin node selects it without opening a lower panel.
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedNode?.type !== CanvasNodeType.Group) {
                setDialogNodeId(clickedNodeId);
            }
        }
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const drag = dragRef.current;
                const { x: dx, y: dy } = canvasDragDeltaFromPointer({ x: drag.startX, y: drag.startY }, { x: event.clientX, y: event.clientY }, currentViewport.k);
                if (Math.abs(event.clientX - drag.startX) > 3 || Math.abs(event.clientY - drag.startY) > 3) {
                    drag.hasMoved = true;
                }
                drag.latestDelta = { dx, dy };

                // Coalesce rather than cancel-and-reschedule: under a high input rate the cancel/
                // requeue pattern can starve the paint. One frame stays pending and always reads the
                // newest delta. The expensive part (rebuilding the preview array and searching for a
                // group target) now runs at most once per frame instead of once per mousemove.
                if (rafRef.current) return;
                rafRef.current = requestAnimationFrame(() => {
                    rafRef.current = null;
                    const { dx: frameDx, dy: frameDy } = drag.latestDelta;
                    setCanvasDragPositionOverrides(new Map([...drag.initialPositions.keys()].map((id) => [id, { x: frameDx, y: frameDy }])));
                    const targetId = findGroupDropTargetFromDelta(drag.movedNodes, drag.reversedCandidateGroups, frameDx, frameDy)?.id ?? null;
                    // Only touch React state when the target actually changes.
                    if (drag.lastDropTargetId !== targetId) {
                        drag.lastDropTargetId = targetId;
                        setDropTargetGroupId(targetId);
                    }
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                if (marqueeRafRef.current) {
                    cancelAnimationFrame(marqueeRafRef.current);
                    marqueeRafRef.current = null;
                }
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            // Record and schedule; the intersect pass runs once per frame rather than per event.
            marqueePointerRef.current = { clientX: event.clientX, clientY: event.clientY };
            if (marqueeRafRef.current) return;
            marqueeRafRef.current = requestAnimationFrame(() => {
                marqueeRafRef.current = null;
                const pointer = marqueePointerRef.current;
                const box = selectionBoxRef.current;
                if (!pointer || !box) return;

                const world = screenToCanvas(pointer.clientX, pointer.clientY);
                const rectX = Math.min(box.startWorldX, world.x);
                const rectY = Math.min(box.startWorldY, world.y);
                const rectW = Math.abs(world.x - box.startWorldX);
                const rectH = Math.abs(world.y - box.startWorldY);
                const nextSelected = new Set<string>(box.additive ? box.initialSelectedNodeIds : []);

                for (const node of nodesRef.current) {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                }

                const nextSelectionBox = { ...box, currentWorldX: world.x, currentWorldY: world.y };
                selectionBoxRef.current = nextSelectionBox;
                setSelectionBox(nextSelectionBox);

                // Selection only changes when the marquee crosses a node edge, so most frames can
                // skip the state update entirely.
                const previous = marqueeSelectionRef.current;
                if (!previous || previous.size !== nextSelected.size || [...nextSelected].some((id) => !previous.has(id))) {
                    marqueeSelectionRef.current = nextSelected;
                    setSelectedNodeIds(nextSelected);
                }
            });
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.handle) {
                    connectNodes(currentConnection, dropTarget.handle);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const createImageFileNode = useCallback(async (file: File, position: Position) => {
        const image = await uploadImage(file);
        const size = fitNodeSize(image.width, image.height);
        const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newNode: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: file.name,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: imageMetadata(image),
        };

        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createVideoFileNode = useCallback(async (file: File, position: Position) => {
        const video = await uploadMediaFile(file, "video");
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Video,
                title: file.name,
                position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                width: size.width,
                height: size.height,
                metadata: videoMetadata(video),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createAudioFileNode = useCallback(async (file: File, position: Position) => {
        const audio = await uploadMediaFile(file, "audio");
        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Audio,
                title: file.name,
                position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                width: spec.width,
                height: spec.height,
                metadata: audioMetadata(audio),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
    }, []);

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || t("canvas.projectPage.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, t],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            void createImageFileNode(file, getCanvasCenter());
            message.success(t("canvas.projectPage.clipboardImageAdded"));
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success(t("canvas.projectPage.clipboardTextAdded"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message, t]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore],.ant-popover,.ant-popconfirm,.ant-modal"))
                return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isFocusSelectionKey(event)) {
                if (editingGestureActive || isCanvasPanning || contextMenu || nodeCreatePosition || pendingConnectionCreate || isFocusSelectionBlocked(target)) return;
                if (focusSelectedNodes()) event.preventDefault();
                return;
            }

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (key === "g" && !isModifierShortcut && !event.altKey && !event.shiftKey &&
                !event.repeat && !event.isComposing && !target?.closest("button,[role='dialog'],.ant-modal,.ant-popover,.ant-dropdown")) {
                if (groupSelectedNodes()) event.preventDefault();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                event.preventDefault();
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [contextMenu, copySelectedNodes, deleteConnection, deleteNodes, editingGestureActive, focusSelectedNodes, groupSelectedNodes, isCanvasPanning, nodeCreatePosition, pendingConnectionCreate, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target", portId?: string) => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType, portId });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
    }, []);
    const handleGeneratedImageDimensions = useCallback((nodeId:string,width:number,height:number)=>{
        setNodes(prev=>{
            let changed=false;
            const next=prev.map(node=>{
                if(node.id!==nodeId)return node;
                const recovered=recoverLegacyGeneratedImageSize(node,width,height);
                if(recovered!==node)changed=true;
                return recovered;
            });
            return changed?next:prev;
        });
    },[]);
    const handleGeneratedVideoDimensions = useCallback((nodeId:string,width:number,height:number,source:"poster"|"video")=>{
        setNodes(prev=>{
            let changed=false;
            const next=prev.map(node=>{
                if(node.id!==nodeId)return node;
                const recovered=recoverLegacyGeneratedVideoSize(node,width,height,source);
                if(recovered!==node)changed=true;
                return recovered;
            });
            return changed?next:prev;
        });
    },[]);

    const handleNodeResizeStart = useCallback((nodeId: string) => {
        setEdgeMotionNodeIds(new Set([nodeId]));
        setIsNodeResizing(true);
        // Same transaction boundary a node drag already has. Without it the history and persistence
        // effects stay live through the gesture: the 180ms history debounce splits one continuous
        // resize into several undo entries, and every settled frame re-serialises the whole store.
        historyPausedRef.current = true;
    }, []);
    const handleNodeResizeEnd = useCallback((_nodeId: string) => {
        setEdgeMotionNodeIds(new Set());
        setIsNodeResizing(false);
        historyPausedRef.current = false;
    }, []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const openTextVersions = useCallback((nodeId: string) => {
        if (nodesRef.current.some(node => node.id === nodeId && supportsTextVersions(node))) setTextVersionsNodeId(nodeId);
    }, []);

    const runTextVersionCommand = useCallback(async (nodeId: string, command: {
        action: "save" | "backup" | "delete" | "confirm" | "restore";
        versionId?: string;
        note?: string;
        mode?: "direct" | "backup" | "overwrite";
    }, expectedContent?: string) => {
        if (textVersionBusyRef.current || activeProjectIdRef.current !== projectId) throw Error("text_versions_operation_busy");
        textVersionBusyRef.current = true;
        setTextVersionBusy(true);
        const key = JSON.stringify([projectId, nodeId, command]);
        const submit = async <T,>(expectedRevision?: number) => {
            const pending = pendingTextVersionRequest.current;
            const operation = pending?.key === key && pending.content === expectedContent ?
                pending : {key, content:expectedContent, id:nanoid(), revision:expectedRevision};
            const payload = {...command, operationId:operation.id, expectedRevision:operation.revision};
            const request = () => canvasApi<T>(versionPath(nodeId), "POST", payload);
            const uncertain = (error: unknown) => error instanceof CanvasApiError &&
                (error.status === 0 || error.status >= 500 || error.code === "backend_invalid_json");
            try {
                const result = await request().catch(error => {
                    if (uncertain(error)) return request();
                    throw error;
                });
                if (pendingTextVersionRequest.current === operation) pendingTextVersionRequest.current = null;
                return result;
            } catch (error) {
                if (activeProjectIdRef.current === projectId) {
                    if (uncertain(error)) pendingTextVersionRequest.current = operation;
                    else if (pendingTextVersionRequest.current === operation) pendingTextVersionRequest.current = null;
                }
                throw error;
            }
        };
        const assertContent = () => {
            const node = nodesRef.current.find(item => item.id === nodeId);
            if (activeProjectIdRef.current !== projectId || !node ||
                (expectedContent !== undefined && versionNodeContent(node) !== expectedContent)) {
                throw Error(t("canvas.textVersions.changedDuringConfirm"));
            }
        };
        try {
            if (command.action === "confirm" || command.action === "restore") {
                let before: CanvasHistoryEntry | undefined;
                let beforeRevision = 0;
                const saved = await commitAssistantCanvasGraphWithSaveBarrier(projectId, ({expectedRevision, assertCurrent}) => {
                    assertContent();
                    assertCurrent();
                    before = createHistoryEntry();
                    beforeRevision = expectedRevision;
                    return submit<CanvasBackendProject>(expectedRevision);
                }, {textVersionNodeId:nodeId});
                if (before && saved.revision > beforeRevision && activeProjectIdRef.current === projectId) {
                    if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
                    historyCommitTimerRef.current = null;
                    const baseline = lastHistoryRef.current;
                    const past = [...historyRef.current.past];
                    if (baseline && !sameCanvasHistoryEntry(baseline, before)) past.push(baseline);
                    historyRef.current.past = [...past, before].slice(-50);
                    historyRef.current.future = [];
                    lastHistoryRef.current = createHistoryEntry();
                    setHistoryState({canUndo:true,canRedo:false});
                }
            } else if (command.action === "save" || command.action === "backup") {
                await awaitCanvasStorePersistence(projectId);
                const expectedRevision = savedCanvasGraphRevision(projectId);
                if (expectedRevision === undefined) throw Error("project_not_loaded");
                assertContent();
                await submit<{ok:true}>(expectedRevision);
            } else {
                await submit<{ok:true}>();
            }
            if (activeProjectIdRef.current === projectId) refreshVersions(value => value + 1);
        } finally {
            if (activeProjectIdRef.current === projectId) {
                textVersionBusyRef.current = false;
                setTextVersionBusy(false);
            }
        }
    }, [createHistoryEntry, projectId, t, versionPath]);

    const saveTextVersion = useCallback(async (nodeId: string, note?: string) => {
        const node = nodesRef.current.find(item => item.id === nodeId);
        if (!node) return;
        await runTextVersionCommand(nodeId, {action:"save", note}, versionNodeContent(node));
        message.success(t("canvas.textVersions.saved"));
    }, [message, runTextVersionCommand, t]);

    const backupStoryDraftBeforeReplace = useCallback(async (nodeId: string) => {
        const node = nodesRef.current.find(item => item.id === nodeId);
        if (!node || node.type !== "drama:source") throw Error("story_snapshot_source_missing");
        await runTextVersionCommand(nodeId, {action:"backup", note:"同步新上游文本前的故事草案"}, versionNodeContent(node));
    }, [runTextVersionCommand]);

    const deleteTextVersion = useCallback(async (nodeId: string, versionId: string) => {
        try {
            await runTextVersionCommand(nodeId, {action:"delete", versionId});
            message.success(t("canvas.textVersions.deleted"));
        } catch (error) {
            message.error(t("canvas.textVersions.saveFailed", {error:String(error)}));
        }
    }, [message, runTextVersionCommand, t]);

    const restoreTextVersion = useCallback((nodeId: string, version: TextVersion) => {
        const node = nodesRef.current.find(item => item.id === nodeId);
        if (!node || !canRestoreNodeVersion(node, version.content)) return;
        const current = versionNodeContent(node);
        const drama = isDramaVersionNode(node);
        const restore = async (mode: "direct" | "backup" | "overwrite") => {
            await runTextVersionCommand(nodeId, {action:"restore", versionId:version.id, mode,
                note:mode === "backup" ? t("canvas.textVersions.backupNote") : undefined}, current);
            message.success(t(drama ? "canvas.textVersions.draftRestored" : "canvas.textVersions.restored"));
        };
        const report = (error: unknown) => message.error(error instanceof Error && error.message.startsWith("text_version_limit") ?
            t("canvas.textVersions.limitReached") : t("canvas.textVersions.saveFailed", {error:String(error)}));
        void restore("direct").catch(error => {
            if (!(error instanceof Error) || !error.message.startsWith("text_version_backup_required")) {
                report(error);
                return;
            }
            const full = textVersions.filter(version=>version.source!=="confirmation").length >= TEXT_VERSIONS_LIMIT;
            const confirmation = Modal.confirm({
                title:t(drama ? "canvas.textVersions.restoreDraft" : "canvas.textVersions.restoreTitle"),
                content:<div data-canvas-shortcuts-ignore>{t(drama ? "canvas.textVersions.restoreDraftPrompt" : "canvas.textVersions.restorePrompt")}{full && <p>{t("canvas.textVersions.limitReached")}</p>}</div>,
                okText:t("canvas.textVersions.backupRestore"), okButtonProps:{disabled:full}, cancelText:t("common.cancel"),
                onOk:() => restore("backup").catch(failure => { report(failure); throw failure; }),
                footer:(_, {OkBtn, CancelBtn}) => <div data-canvas-shortcuts-ignore className="flex justify-end gap-2">
                    <CancelBtn/><Button onClick={() => void restore("overwrite").then(() => confirmation.destroy(), report)}>{t("canvas.textVersions.overwrite")}</Button><OkBtn/>
                </div>,
            });
        });
    }, [message, runTextVersionCommand, t, textVersions]);

    const confirmDramaVersion = useCallback(async (nodeId: string, draft: string) => {
        try {
            await runTextVersionCommand(nodeId, {action:"confirm"}, draft);
        } catch (error) {
            if(error instanceof Error&&error.message.startsWith("drama_asset_in_use")){
                throw Error("待删除的资产或变体仍被分镜草案或已确认镜头使用，请先迁移相关镜头引用并重新确认");
            }
            if (error instanceof Error && error.message.startsWith("text_version_limit")) {
                throw Error(t("canvas.textVersions.episodeArchiveLimit"));
            }
            throw error;
        }
    }, [runTextVersionCommand, t]);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content } } : node)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        setExpandedImageNodeIds((current) => {
            const next = new Set(current);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
        });
    }, []);

    const setBatchPrimary = useCallback((nodeId: string, imageId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const image = node.metadata?.images?.find((item) => item.id === imageId);
                if (!image?.content) return node;
                const edge = Math.max(node.width, node.height);
                const size = node.metadata?.freeResize ? { width: node.width, height: node.height } : fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
                return {
                    ...node,
                    position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 },
                    ...size,
                    metadata: {
                        ...node.metadata,
                        content: image.content,
                        storageKey: image.storageKey,
                        naturalWidth: image.naturalWidth,
                        naturalHeight: image.naturalHeight,
                        bytes: image.bytes,
                        mimeType: image.mimeType,
                        primaryImageId: image.id,
                    },
                };
            }),
        );
    }, []);

    const duplicateBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        const id = nanoid();
        const edge = Math.max(node.width, node.height);
        const size = fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
        const copy: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: node.title,
            position: { x: node.position.x + node.width * 2 + 96, y: node.position.y + node.height / 2 - size.height / 2 },
            ...size,
            metadata: {
                content: image.content,
                storageKey: image.storageKey,
                naturalWidth: image.naturalWidth,
                naturalHeight: image.naturalHeight,
                bytes: image.bytes,
                mimeType: image.mimeType,
                status: NODE_STATUS_SUCCESS,
                prompt: node.metadata?.prompt,
                generationType: node.metadata?.generationType,
                model: node.metadata?.model,
                size: node.metadata?.size,
                quality: node.metadata?.quality,
                background: node.metadata?.background,
                references: node.metadata?.references,
            },
        };
        setNodes((prev) => [...prev, copy]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: updateCanvasNodePrompt(node.metadata, prompt) } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>, boundWorkflowName?: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch, boundWorkflowName) : node)));
    }, []);

    // Commit the React graph before awaiting the store barrier. On failure
    // restore only unchanged optimistic fields and keep the editor's local draft.
    const persistStoryPatch=useCallback(async(nodeId:string,patch:StoryDraftPatch)=>{
        const before=nodesRef.current.find(node=>node.id===nodeId);
        if(activeProjectIdRef.current!==projectId||before?.type!=="drama:source")throw Error("故事节点已不存在");
        const commit=(value:StoryDraftPatch)=>{
            flushSync(()=>handleConfigNodeChange(nodeId,value));
            updateProject(projectId,{nodes:nodesRef.current,connections:connectionsRef.current});
        };
        commit(patch);
        try{await awaitCanvasStorePersistence(projectId);}
        catch(error){
            if(activeProjectIdRef.current===projectId){
                const current=nodesRef.current.find(node=>node.id===nodeId);
                if(current?.type==="drama:source"){
                    const rollback=rollbackStoryDraftPatch(before.metadata,current.metadata,patch);
                    if(rollback)commit(rollback);
                }
            }
            throw error;
        }
        const current=nodesRef.current.find(node=>node.id===nodeId);
        if(activeProjectIdRef.current!==projectId||current?.type!=="drama:source"||
            !storyDraftPatchMatches(before.metadata,current.metadata,patch))throw Error("保存期间故事内容已发生变化，请核对最新草案");
    },[projectId,handleConfigNodeChange,updateProject]);

    const downloadNodeImage = useCallback((node: CanvasNodeData) => {
        if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
        saveAs(node.metadata.content, `canvas-${node.type}-${node.id}.${node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(node.metadata.content)}`);
    }, []);

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            try {
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                await awaitAssetStorePersistence();
            message.success(t("common.addedToAssets"));
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                addAsset({
                    kind: "video",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                });
                await awaitAssetStorePersistence();
            message.success(t("common.addedToAssets"));
                return;
            }
            if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
            const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
            addAsset({
                kind: "image",
                title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                coverUrl: node.metadata.content,
                tags: [],
                source: "Canvas",
                data: {
                    dataUrl,
                    storageKey: node.metadata.storageKey,
                    width: node.metadata.naturalWidth || node.width,
                    height: node.metadata.naturalHeight || node.height,
                    bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.metadata.mimeType || "image/png",
                },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
            });
            await awaitAssetStorePersistence();
            message.success(t("common.addedToAssets"));
            } catch(error) { message.error(String(error)); }
        },
        [addAsset, message, t],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY },
                    { content: t("canvas.projectPage.reversePreset"), prompt: t("canvas.projectPage.reversePreset"), status: NODE_STATUS_SUCCESS, fontSize: 14 },
                ),
                title: t("canvas.projectPage.reverseTitle"),
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: t("canvas.reverseComposer", { imageId: node.id, textId: textNode.id }),
                    },
                ),
                title: t("canvas.projectPage.reverseConfigTitle"),
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message, t],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content) return;
        const cropped = await cropDataUrl(node.metadata.content, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(220, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Cropped Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
    }, []);

    const captureVideoFrame = useCallback(async (source: CanvasNodeData, blob: Blob, timeMs: number) => {
        const projectAtStart = projectId;
        const sourceContent = source.metadata?.content;
        const sourceStorageKey = source.metadata?.storageKey;
        const liveSource = nodesRef.current.find((item) => item.id === source.id);
        if (!pageMountedRef.current || !sourceContent || activeProjectIdRef.current !== projectAtStart || !liveSource || liveSource.type !== CanvasNodeType.Video || liveSource.metadata?.content !== sourceContent || liveSource.metadata?.storageKey !== sourceStorageKey) return;
        const image = await uploadImage(blob);
        const stillCurrent = pageMountedRef.current && activeProjectIdRef.current === projectAtStart && nodesRef.current.some((item) => item.id === source.id && item.type === CanvasNodeType.Video && item.metadata?.content === sourceContent && item.metadata?.storageKey === sourceStorageKey);
        if (!stillCurrent) return;
        const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const placed = findVideoFramePosition(source, size, nodesRef.current);
        const id = nanoid();
        const stamp = `${Math.floor(timeMs / 60000)}:${((timeMs % 60000) / 1000).toFixed(2).padStart(5, "0")}`;
        const child: CanvasNodeData = {
            id, type: CanvasNodeType.Image,
            title: t("canvas.projectPage.videoFrameNodeTitle", { name: source.title || t("canvas.node.video"), time: stamp }),
            position: placed, width: size.width, height: size.height,
            metadata: { ...imageMetadata(image), videoFrame: { sourceNodeId: source.id, timeMs } },
        };
        if (historyCommitTimerRef.current) { clearTimeout(historyCommitTimerRef.current); historyCommitTimerRef.current = null; }
        const previous = createHistoryEntry();
        const baseline = lastHistoryRef.current;
        const past = [...historyRef.current.past];
        if (baseline && !sameCanvasHistoryEntry(baseline, previous)) past.push(baseline);
        past.push(previous);
        historyRef.current.past = past.slice(-50);
        historyRef.current.future = [];
        setHistoryState({ canUndo: true, canRedo: false });
        const nextNodes = [...nodesRef.current, child];
        const nextConnections = [...connectionsRef.current, { id: nanoid(), fromNodeId: source.id, toNodeId: id }];
        const nextHistory: CanvasHistoryEntry = { ...previous, nodes: nextNodes, connections: nextConnections };
        lastHistoryRef.current = nextHistory;
        nodesRef.current = nextNodes; connectionsRef.current = nextConnections;
        setNodes(nextNodes); setConnections(nextConnections);
        setSelectedNodeIds(new Set([id])); setSelectedConnectionId(null);
        message.success(t("canvas.videoFrame.captureSuccess"));
    }, [createHistoryEntry, message, projectId, t]);

    const [extractingAudioIds, setExtractingAudioIds] = useState<ReadonlySet<string>>(new Set());
    const commitExtractedAudio = useCallback((source: CanvasNodeData, result: ExtractedAudio) => {
        const id = nanoid();
        const { width, height } = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        const child: CanvasNodeData = {
            id, type: CanvasNodeType.Audio, title: `${source.title || t("canvas.node.video")} · 音频`,
            position: findVideoFramePosition(source, { width, height }, nodesRef.current), width, height,
            metadata: extractedAudioMetadata(result, source),
        };
        if (historyCommitTimerRef.current) { clearTimeout(historyCommitTimerRef.current); historyCommitTimerRef.current = null; }
        const previous = createHistoryEntry(); const baseline = lastHistoryRef.current; const past = [...historyRef.current.past];
        if (baseline && !sameCanvasHistoryEntry(baseline, previous)) past.push(baseline);
        past.push(previous); historyRef.current.past = past.slice(-50); historyRef.current.future = []; setHistoryState({ canUndo: true, canRedo: false });
        const nextNodes = [...nodesRef.current, child];
        const nextConnections = [...connectionsRef.current, { id: nanoid(), fromNodeId: source.id, toNodeId: id }];
        lastHistoryRef.current = { ...previous, nodes: nextNodes, connections: nextConnections };
        nodesRef.current = nextNodes; connectionsRef.current = nextConnections; setNodes(nextNodes); setConnections(nextConnections);
        setSelectedNodeIds(new Set([id])); setSelectedConnectionId(null);
        message.success("已提取音频");
    }, [createHistoryEntry, message, t]);
    const audioExtractionCallbacks = useRef({ commitExtractedAudio });
    audioExtractionCallbacks.current = { commitExtractedAudio };
    const audioExtraction = useMemo(() => createVideoAudioExtractionController({
        projectId,
        getSource: id => pageMountedRef.current && activeProjectIdRef.current === projectId
            ? nodesRef.current.find(node => node.id === id) : undefined,
        saveSource: async () => {
            updateProject(projectId, { nodes: nodesRef.current, connections: connectionsRef.current });
            await awaitCanvasStorePersistence(projectId);
        },
        onResult: (source, result) => audioExtractionCallbacks.current.commitExtractedAudio(source, result),
        onError: error => message.error(audioExtractionErrorMessage(error)),
        onChange: setExtractingAudioIds,
    }), [projectId, updateProject, message]);
    useEffect(() => {
        const cancelAll = () => audioExtraction.dispose();
        window.addEventListener("pagehide", cancelAll);
        return () => { window.removeEventListener("pagehide", cancelAll); cancelAll(); };
    }, [audioExtraction]);
    useEffect(() => { audioExtraction.reconcile(); }, [audioExtraction, nodes]);

    const trimAudioNode = useCallback(async (source: CanvasNodeData, blob: Blob, startMs: number, endMs: number, durationMs: number, signal: AbortSignal) => {
        const projectAtStart = projectId;
        const sourceContent = source.metadata?.content;
        const sourceStorageKey = source.metadata?.storageKey;
        const isCurrent = () => pageMountedRef.current && activeProjectIdRef.current === projectAtStart && nodesRef.current.some((item) => item.id === source.id && item.type === CanvasNodeType.Audio && item.metadata?.content === sourceContent && item.metadata?.storageKey === sourceStorageKey);
        if (!sourceContent || !isCurrent()) return;
        let audio: Awaited<ReturnType<typeof uploadMediaFile>> | null = null;
        try {
            audio = await uploadMediaFile(blob, "audio");
            if (signal.aborted || !isCurrent()) return;
            const id = nanoid();
            const startLabel = `${Math.floor(startMs / 60000)}:${((startMs % 60000) / 1000).toFixed(2).padStart(5, "0")}`;
            const endLabel = `${Math.floor(endMs / 60000)}:${((endMs % 60000) / 1000).toFixed(2).padStart(5, "0")}`;
            const baseName = (source.title || t("canvas.node.audio")).replace(/\.\w+$/, "");
            const width = NODE_DEFAULT_SIZE[CanvasNodeType.Audio].width;
            const height = NODE_DEFAULT_SIZE[CanvasNodeType.Audio].height;
            const position = findVideoFramePosition(source, { width, height }, nodesRef.current);
            const trimmedAudio = { ...audio, durationMs };
            const child: CanvasNodeData = { id, type: CanvasNodeType.Audio, title: t("canvas.audioTrim.nodeTitle", { name: baseName, start: startLabel, end: endLabel }), position, width, height, metadata: { ...audioMetadata(trimmedAudio), audioTrim: { sourceNodeId: source.id, startMs, endMs } } };
            if (historyCommitTimerRef.current) { clearTimeout(historyCommitTimerRef.current); historyCommitTimerRef.current = null; }
            const previous = createHistoryEntry(); const baseline = lastHistoryRef.current; const past = [...historyRef.current.past];
            if (baseline && !sameCanvasHistoryEntry(baseline, previous)) past.push(baseline);
            past.push(previous); historyRef.current.past = past.slice(-50); historyRef.current.future = []; setHistoryState({ canUndo: true, canRedo: false });
            const nextNodes = [...nodesRef.current, child]; const nextConnections = [...connectionsRef.current, { id: nanoid(), fromNodeId: source.id, toNodeId: id }];
            lastHistoryRef.current = { ...previous, nodes: nextNodes, connections: nextConnections };
            nodesRef.current = nextNodes; connectionsRef.current = nextConnections; setNodes(nextNodes); setConnections(nextConnections);
            setSelectedNodeIds(new Set([id])); setSelectedConnectionId(null);
            message.success(t("canvas.audioTrim.success"));
        } catch {
            message.error(t("canvas.audioTrim.failed"));
        }
    }, [createHistoryEntry, message, projectId, t]);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const pieces = await splitDataUrl(node.metadata.content, params);
            const gap = 16;
            const cellWidth = node.width / params.columns;
            const cellHeight = node.height / params.rows;
            const startX = node.position.x + node.width + 96;
            const startY = node.position.y;
            const childNodes = await Promise.all(
                pieces.map(async (piece) => {
                    const image = await uploadImage(piece.dataUrl);
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                }),
            );
            setNodes((prev) => [...prev, ...childNodes]);
            setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
        },
        [message, t],
    );

    /** Mask edits and angle redraws also use the existing model JobCoordinator.
     * The materializer creates the resulting child node; no optimistic duplicate.
     */
    const submitSqliteImageEdit = useCallback(async (
        node: CanvasNodeData, generationConfig: typeof defaultConfig,
        prompt: string, source: ReferenceImage, mask?: ReferenceImage,
    ) => {
        const channel=resolveModelChannel(effectiveConfig,generationConfig.model);
        const provider=modelChannelProvider(channel,"image");
        if(!provider||!channel)throw Error("sqlite_image_edit_provider_unsupported");
        if(!projectLoaded)throw Error("画布项目尚未加载完成");
        if(resolveModelScript(effectiveConfig,generationConfig.model))
            throw Error("自定义模型脚本暂不支持图片编辑");
        const submissionKey=projectId+":"+node.id;
        if(sqliteModelSubmitLocksRef.current.has(submissionKey))
            throw Error("该节点已有模型任务正在提交");
        sqliteModelSubmitLocksRef.current.add(submissionKey);
        try {
            await ensureSqliteModelChannelForExecution(channel,provider);
            const bridge=createSqliteComfyBridge({projectId,
                getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
            const job=await startSqliteModelGeneration({
                projectId,sourceNodeId:node.id,nodes:[...nodesRef.current],
                connections:[...connectionsRef.current],channelId:channel.id,channelBaseUrl:channel.baseUrl,provider,
                referenceImages:[source],...(mask?{maskImage:mask}:{}),bridge,
                task:{kind:"image",model:modelOptionName(generationConfig.model),prompt,
                    size:openAiImageSize(generationConfig.size),
                    quality:["auto","low","medium","high"].includes(generationConfig.quality)?
                        generationConfig.quality:"auto"},
            });
            monitorSqliteJobRef.current(job.id,true);
            message.info("图片编辑任务已提交："+job.id+"，完成后自动追加图片节点");
        } finally {
            sqliteModelSubmitLocksRef.current.delete(submissionKey);
        }
    },[effectiveConfig,projectId,projectLoaded,message]);

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            const opened=maskEditSourceRef.current;
            const sourceImage=opened?.nodeId===node.id?resolveCanvasImage(node,opened.imageId):undefined;
            const sourceUrl=opened?.content|| (opened?.storageKey?canvasCasUrl(opened.storageKey):undefined);
            if (!opened||!sourceImage||sourceImage.storageKey!==opened.storageKey||!sourceUrl) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: node.metadata?.size || "auto" };
            const userPrompt = payload.prompt?.trim()??"";
            if(modelChannelProvider(resolveModelChannel(effectiveConfig,generationConfig.model),"image")){
                const editPrompt=t("canvas.projectPage.maskPrompt",{prompt:userPrompt});
                const source:ReferenceImage={id:opened.imageId??node.id,name:node.title||node.id,
                    type:sourceImage.mimeType||"image/png",dataUrl:sourceUrl,
                    storageKey:sourceImage.storageKey};
                const mask:ReferenceImage={id:node.id+"-mask",name:"mask.png",type:"image/png",
                    dataUrl:payload.maskDataUrl};
                try{
                    await submitSqliteImageEdit(node,generationConfig,editPrompt,source,mask);
                    setMaskEditNodeId(null);
                }catch(error){message.error(error instanceof Error?error.message:String(error))}
                return;
            }
            message.error("当前图片渠道没有可用的后端图片编辑 adapter；蒙版编辑未提交。");
                return;
        },
        [effectiveConfig, message, submitSqliteImageEdit, t],
    );

    const saveImageNodeMask = useCallback(async(node:CanvasNodeData,maskDataUrl:string)=>{
        const opened=maskEditSourceRef.current;
        if(!opened||opened.nodeId!==node.id)throw Error("蒙版编辑目标已变化，请重新打开编辑器");
        const current=nodesRef.current.find(item=>item.id===node.id);
        const source=current?resolveCanvasImage(current,opened.imageId):undefined;
        if(!source?.storageKey||source.storageKey!==opened.storageKey||source.content!==opened.content)throw Error("原图已更换，请重新编辑蒙版");
        const stored=await uploadImage(maskDataUrl);
        if((source.width&&stored.width!==source.width)||(source.height&&stored.height!==source.height))throw Error("蒙版尺寸与原图不一致，请重新编辑");
        const latest=nodesRef.current.find(item=>item.id===node.id);
        const latestSource=latest?resolveCanvasImage(latest,opened.imageId):undefined;
        if(!latest||latestSource?.storageKey!==opened.storageKey||latestSource.content!==opened.content)
            throw Error("蒙版保存期间原图已变化，请重新编辑");
        const mask={storageKey:stored.storageKey,width:stored.width,height:stored.height,bytes:stored.bytes,sourceStorageKey:opened.storageKey,...(opened.imageId?{sourceImageId:opened.imageId}:{})};
        const updated=opened.imageId?{...latest,metadata:{...latest.metadata,images:latest.metadata?.images?.map(image=>image.id===opened.imageId?{...image,mask}:image)}}:
            {...latest,metadata:{...latest.metadata,mask}};
        setNodes(nodesRef.current.map(item=>item.id===node.id?updated:item));
        setMaskEditNodeId(null);
    },[]);
    const clearImageNodeMask=useCallback((node:CanvasNodeData)=>{
        const opened=maskEditSourceRef.current;if(!opened||opened.nodeId!==node.id)return;
        setNodes(nodesRef.current.map(item=>item.id!==node.id?item:opened.imageId?{...item,metadata:{...item.metadata,images:item.metadata?.images?.map(image=>image.id===opened.imageId?({...image,mask:undefined}):image)}}:{...item,metadata:{...item.metadata,mask:undefined}}));
        setMaskEditNodeId(null);
    },[]);

    const openBboxEditor=useCallback(async(node:CanvasNodeData)=>{
        const request=++bboxOpenRequest.current;
        let dimensions:ComfyMediaDimensions|undefined;
        const defaults=!node.metadata?.model?effectiveConfig.comfyWorkflowDefaults?.image:undefined;
        const binding=node.metadata?.comfyMediaPreset??(defaults?{...defaults,overrides:{},slots:{}}:undefined);
        if(binding)try{
            const template=await getComfyTemplate(binding.templateId,binding.templateRevision);
            if(template)dimensions=resolveComfyMediaDimensions(template,binding,true);
        }catch{/* The editor remains usable with manual dimensions when a preset is unavailable. */}
        if(request!==bboxOpenRequest.current)return;
        const current=nodesRef.current.find(item=>item.id===node.id);
        if(!current||current.type!==CanvasNodeType.Image)return;
        const resolved=resolveCanvasImage(current);
        let sourceImage:typeof bboxSourceImage;
        try {
            if (resolved?.content || resolved?.storageKey) {
                const dataUrl = await imageToDataUrl({storageKey:resolved.storageKey,dataUrl:resolved.content});
                if (dataUrl) sourceImage = await prepareBboxAnalysisImage(dataUrl);
                else throw Error("bbox_image_invalid");
            } else if (!resolved && current.metadata?.images?.length) {
                message.warning(t("canvas.bboxEditor.primaryImageRequired"));
            }
        } catch {
            if (request === bboxOpenRequest.current) message.warning(t("canvas.bboxEditor.referenceReadFailed"));
        }
        if (request !== bboxOpenRequest.current || !nodesRef.current.some(item => item.id === node.id && item.type === CanvasNodeType.Image)) return;
        setBboxSourceImage(sourceImage);
        setBboxInitialDimensions(dimensions);
        setBboxLayoutNodeId(node.id);
    },[effectiveConfig.comfyWorkflowDefaults,message,t]);

    const applyBboxLayout = useCallback((nodeId: string, layout: BBoxLayout, _promptJson: string, width: number, height: number, replacePrompt: boolean) => {
        const latest = nodesRef.current.find((item) => item.id === nodeId);
        const issue = validateBboxLayout(layout);
        if (!latest) { message.warning(t("canvas.bboxEditor.targetRemoved")); setBboxLayoutNodeId(null); return; }
        if (latest.type !== CanvasNodeType.Image) { message.warning(t("canvas.bboxEditor.targetChanged")); setBboxLayoutNodeId(null); return; }
        if (issue) {
            const text = issue.startsWith("Global caption") ? t("canvas.bboxEditor.captionRequired") : issue.startsWith("Add at least") ? t("canvas.bboxEditor.visibleRequired") : issue.startsWith("Complete the caption") ? t("canvas.bboxEditor.captionTextRequired", { kind: issue.split("for ").at(-1)?.replace(/\.$/, "") }) : issue.startsWith("Fix the bounds") ? t("canvas.bboxEditor.boundsInvalid", { kind: issue.split("for ").at(-1)?.replace(/\.$/, "") }) : issue;
            message.warning(text); return;
        }
        if (layout.width !== width || layout.height !== height || !isSupportedBboxGenerationSize(width, height)) { message.warning(t("canvas.bboxEditor.supportedSizeRequired")); return; }
        const compiled = bboxLayoutToModelJson(layout);
        const graph = applyBboxLayoutToGraph({ nodes: nodesRef.current, connections: connectionsRef.current, nodeId, layout, promptJson: compiled, replacePrompt, makeTextNode: () => createCanvasNode(CanvasNodeType.Text, { x: 0, y: 0 }, { content: compiled, status: "success" }), makeConnectionId: nanoid });
        if (!graph) { message.warning(t("canvas.bboxEditor.targetChanged")); setBboxLayoutNodeId(null); return; }
        setNodes(graph.nodes);
        setConnections(graph.connections);
        if (graph.selectedNodeId) { setSelectedNodeIds(new Set([graph.selectedNodeId])); setSelectedConnectionId(null); }
        setBboxLayoutNodeId(null);
    }, [message, t]);

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
        if (!node.metadata?.content) return;
        setUpscaleNodeId(null);
        const upscaled = await upscaleDataUrl(node.metadata.content, params);
        const image = await uploadImage(upscaled);
        const size = fitNodeSize(image.width, image.height);
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Upscaled Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width: size.width,
            height: size.height,
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
    }, []);

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if(modelChannelProvider(resolveModelChannel(effectiveConfig,generationConfig.model),"image")){
                const source:ReferenceImage={id:node.id,name:node.title||node.id,
                    type:node.metadata.mimeType||"image/png",dataUrl:node.metadata.content,
                    storageKey:node.metadata.storageKey};
                try{
                    await submitSqliteImageEdit(node,generationConfig,buildAnglePrompt(params),source);
                    setAngleNodeId(null);
                }catch(error){message.error(error instanceof Error?error.message:String(error))}
                return;
            }
            message.error("当前图片渠道没有可用的后端图片编辑 adapter；角度生成未提交。");
            return;
                        return;
        },
        [effectiveConfig, message, submitSqliteImageEdit, t],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []).filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/") || isAudioFile(f));
            if (!files.length) {
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            const target = uploadTargetRef.current;
            const basePosition = target?.position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const STAGGER = 40; // Offset between multiple imported files.

            // When replacing a target node, use the first file as the replacement and create the rest nearby.
            if (target?.nodeId) {
                const [first, ...rest] = files;

                // Replace the target node with the first file.
                if (isAudioFile(first)) {
                    const audio = await uploadMediaFile(first, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Audio,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                      width: spec.width,
                                      height: spec.height,
                                      metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else if (first.type.startsWith("video/")) {
                    const video = await uploadMediaFile(first, "video");
                    const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Video,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                      width: nextSize.width,
                                      height: nextSize.height,
                                      metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else {
                    const image = await uploadImage(first);
                    const s = fitNodeSize(image.width, image.height);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Image,
                                      title: first.name,
                                      width: s.width,
                                      height: s.height,
                                      metadata: {
                                          ...node.metadata,
                                          ...imageMetadata(image),
                                          errorDetails: undefined,
                                          freeResize: false,
                                          images: undefined,
                                          generationType: undefined,
                                          model: undefined,
                                          size: undefined,
                                          quality: undefined,
                                          count: undefined,
                                          references: undefined,
                                          primaryImageId: undefined,
                                      },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                }

                // Create the remaining files near the target node.
                for (let i = 0; i < rest.length; i++) {
                    const offsetPos = { x: basePosition.x + (i + 1) * STAGGER, y: basePosition.y + (i + 1) * STAGGER };
                    const f = rest[i];
                    if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            } else {
                // Without a replacement target, create all files near the canvas center.
                for (let i = 0; i < files.length; i++) {
                    const offsetPos = { x: basePosition.x + i * STAGGER, y: basePosition.y + i * STAGGER };
                    const f = files[i];
                    if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            }

            uploadTargetRef.current = null;
            event.target.value = "";
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, screenToCanvas, size.height, size.width],
    );

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const files = Array.from(event.dataTransfer.files).filter((item) => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item));
            if (!files.length) return;

            const basePos = screenToCanvas(event.clientX, event.clientY);
            const STAGGER = 40;
            for (let i = 0; i < files.length; i++) {
                const pos = { x: basePos.x + i * STAGGER, y: basePos.y + i * STAGGER };
                const f = files[i];
                if (isAudioFile(f)) {
                    void createAudioFileNode(f, pos);
                } else if (f.type.startsWith("video/")) {
                    void createVideoFileNode(f, pos);
                } else {
                    void createImageFileNode(f, pos);
                }
            }
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, screenToCanvas],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProjectTitle || t("canvas.projectPage.untitledCanvas"));
        setTitleEditing(true);
    }, [currentProjectTitle, t]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameProject(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameProject, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if (!isNativeDescendantEvent(event.currentTarget,event.target)) return;
        // The browser's native input/textarea menu is the only reliable
        // way to paste without clipboard-read API permission restrictions.
        if (isNativeTextEditorTarget(event.target)) {
            setContextMenu(null);
            return;
        }
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);

    const activeShotGroup=shotPanel?.groupId?nodes.find(node=>node.id===shotPanel.groupId&&node.metadata?.shotGroup):undefined;
    const panelShots=activeShotGroup?.metadata?.shotGroup?.shots??shotPanel?.shots??[];
    const shotBatchPath=`/api/v1/projects/${encodeURIComponent(projectId)}/shot-batches`;
    useEffect(()=>{setShotPanel(null);setShotBatch(null);},[projectId]);
    useEffect(()=>{
        if(!projectLoaded)return;
        let disposed=false;
        const observed=new Set<string>();
        const refresh=()=>void canvasApi<Array<NonNullable<typeof shotBatch>>>(shotBatchPath).then(batches=>{
            if(disposed)return;
            if(shotPanel)setShotBatch(batches.find(batch=>shotPanel.groupId?batch.groupId===shotPanel.groupId:
                !batch.groupId&&batch.items.some(item=>shotPanel.shots.some(shot=>shot.shotId===item.shotId)))??null);
            for(const batch of batches){
                for(const item of batch.items){
                    if(!item.jobId||observed.has(item.jobId)||["failed","cancelled","submission_unknown"].includes(item.status))continue;
                    observed.add(item.jobId);
                    observedShotJobs.current.add(item.jobId);
                    if(item.status!=="succeeded"||!nodesRef.current.some(node=>node.metadata?.comfyArtifact?.runId===item.jobId))
                        monitorSqliteJobRef.current(item.jobId,item.status!=="succeeded");
                }
            }
        }).catch(()=>{});
        refresh();
        const timer=window.setInterval(refresh,1500);
        return ()=>{disposed=true;window.clearInterval(timer);};
    },[projectLoaded,shotBatchPath,shotPanel]);
    const editShotGroup=(shots:CanvasShot[])=>{
        if(!activeShotGroup)return;
        checkedShots.current.clear();
        setShotChecks(shots.flatMap((shot,index)=>{
            const oldIndex=panelShots.findIndex(item=>item.shotId===shot.shotId);
            const oldPrevious=panelShots[oldIndex-1]?.shotId;
            const previous=shots[index-1]?.shotId;
            return shot.mode==="continuity"&&oldPrevious!==previous?
                [{shotId:shot.shotId,state:"blocked" as const,reason:"前镜已变化，请重新检查"}]:[];
        }));
        setNodes(current=>current.map(node=>{
            if(node.id===activeShotGroup.id)return {...node,metadata:{...node.metadata,shotGroup:{shots}}};
            if(node.metadata?.groupId===activeShotGroup.id&&
               panelShots.some(shot=>shot.generationNodeId===node.id)&&!shots.some(shot=>shot.generationNodeId===node.id))
                return {...node,metadata:{...node.metadata,groupId:undefined}};
            return node;
        }));
    };
    const prepareShotBatch=async(readOnly:boolean,confirmedIds?:Set<string>,resumingItems:ShotBatchItem[]=[])=>{
        const graph={nodes:nodesRef.current,connections:connectionsRef.current};
        const group=shotPanel?.groupId?graph.nodes.find(node=>node.id===shotPanel.groupId):undefined;
        const shots=group?.metadata?.shotGroup?.shots??panelShots;
        const bridge=createSqliteComfyBridge({projectId,getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
        const checks:ShotCheck[]=[];
        const signatures=new Map<string,string>();
        const items:Array<{
            shotId:string;nodeId:string;sourceNodeFingerprint:string;previousShotId?:string;take?:CanvasShot["take"];continuitySourceId?:string;
            snapshot:{adapterKind:string;instanceId:string;comfyTemplate:NonNullable<Awaited<ReturnType<typeof getComfyTemplate>>>;
                comfyRequest:Awaited<ReturnType<typeof prepareBackendComfyWorkflowRun>>["comfyRequest"];
                comfyTargetBinding?:Awaited<ReturnType<typeof prepareBackendComfyWorkflowRun>>["comfyTargetBinding"]};
        }>=[];
        let tailAvailable:Promise<boolean>|undefined;
        for(const [index,shot] of shots.entries()){
            if(!confirmedIds&&excludedShots.has(shot.shotId))continue;
            if(confirmedIds&&!confirmedIds.has(shot.shotId))continue;
            try{
                const node=graph.nodes.find(candidate=>candidate.id===shot.generationNodeId);
                if(!node||group&&node.metadata?.groupId!==group.id)throw Error("镜头节点已移除或离开镜头组");
                if(!isShotNode(node))throw Error("请选择视频生成节点");
                const mediaBinding=isVideoShotNode(node)?resolveComfyWorkflowSelection(effectiveConfig,node,"video"):undefined;
                const binding=isVideoShotNode(node)?mediaBinding:node.metadata?.comfyWorkflow;
                if(!binding)throw Error("此节点未使用本地 ComfyUI 视频工作流");
                const template=await getComfyTemplate(binding.templateId,binding.templateRevision);
                if(!template||mediaBinding&&template.mediaUseCase?.channel!=="video")throw Error("本地视频工作流模板不可用");
                const instanceId=(mediaBinding?.instanceId||globalComfyInstanceId);
                if(!instanceId)throw Error("请先设置本地 ComfyUI 实例");
                const ports=template.ports.filter(port=>port.direction==="source"&&port.capture?.adapterId&&port.capture.kind!=="none");
                if(!ports.some(port=>port.capture?.kind==="video"))throw Error("工作流没有可捕获的视频输出");
                const outputPortIds=mediaBinding&&template.mediaUseCase?[template.mediaUseCase.primaryOutputPortId,...(template.mediaUseCase.additionalOutputPortIds??[])]:ports.map(port=>port.id);
                const previous=shot.mode==="continuity"?shots[index-1]:undefined;
                if(shot.mode==="continuity"&&!previous)throw Error("没有可承接的上一镜");
                if(previous){
                    tailAvailable??=canvasApi<{tailFrames:boolean}>(shotBatchPath+"/capabilities").then(value=>value.tailFrames);
                    if(!await tailAvailable)throw Error("本地 FFmpeg 不可用");
                }
                const previousIncluded=previous&&(items.some(item=>item.shotId===previous.shotId)||
                    resumingItems.some(item=>item.shotId===previous.shotId&&item.jobId&&
                        !["failed","cancelled","blocked","submission_unknown","blocked_credential"].includes(item.status)));
                const takes=previous?shotTakes(previous,graph.nodes):[];
                const take=previous&&!previousIncluded?(previous.take??(takes.length===1?takes[0]:undefined)):undefined;
                if(previous&&!previousIncluded&&!take&&takes.length>1){checks.push({shotId:shot.shotId,state:"choose",reason:"请选定上一镜成品"});continue;}
                if(previous&&!previousIncluded&&!take)throw Error("上一镜没有可用成品或未通过检查");
                if(take){
                    const url=canvasCasUrl(take.storageKey);
                    const stat=url&&await fetch(url,{method:"HEAD",credentials:"same-origin",cache:"no-store"});
                    if(!stat||!stat.ok||!stat.headers.get("content-type")?.startsWith("video/"))throw Error("已选上一镜成品不可读");
                }
                const continuitySourceId=previous?`shot-tail-${shot.shotId}`:undefined;
                const prompt=buildNodeGenerationContext(node.id,graph.nodes,graph.connections,node.metadata?.composerContent??node.metadata?.prompt??"").prompt;
                const prepared=await prepareBackendComfyWorkflowRun({bridge,projectId,workflowNode:node,...graph,template,instanceId,outputPortIds,
                    ...(mediaBinding?{mediaBinding,prompt,workflowMode:"video",generationMode:mediaBinding.mediaMode}:{}),
                },{readOnly,continuitySourceId});
                const inspection=await canvasApi<{ready:boolean;reason?:string}>(shotBatchPath+"/inspect","POST",{
                    instanceId,comfyTemplate:template,comfyRequest:prepared.comfyRequest,
                });
                if(!inspection.ready)throw Error(inspection.reason==="shot_online_comfy_node"?"该工作流包含需要线上服务的 ComfyUI 节点":
                    inspection.reason==="shot_comfy_node_missing"?"本地 ComfyUI 缺少工作流节点":inspection.reason??"本地工作流检查失败");
                const fingerprint=await fingerprintBackendSource(graph,node.id);
                const sourceNodeFingerprint=prepared.comfyTargetBinding?await fingerprintComfyTargetBinding(fingerprint,prepared.comfyTargetBinding):fingerprint;
                const signature=JSON.stringify({sourceNodeFingerprint,previous:previous?.shotId,take,instanceId,template:template.revision});
                if(!readOnly&&checkedShots.current.get(shot.shotId)!==signature)throw Error("镜头或素材已变化，请重新检查");
                signatures.set(shot.shotId,signature);
                items.push({shotId:shot.shotId,nodeId:node.id,sourceNodeFingerprint,previousShotId:previous?.shotId,
                    take,continuitySourceId,snapshot:{adapterKind:"comfy",instanceId,comfyTemplate:template,
                        comfyRequest:prepared.comfyRequest,comfyTargetBinding:prepared.comfyTargetBinding}});
                checks.push({shotId:shot.shotId,state:take?"takeReady":previous?"waiting":"ready"});
            }catch(error){checks.push({shotId:shot.shotId,state:"blocked",reason:error instanceof Error?error.message:String(error)});}
        }
        return {graph,checks,items,signatures};
    };
    const runShotAction=async(work:()=>Promise<void>)=>{
        if(shotOperation.current)return;
        shotOperation.current=true;setShotBusy(true);
        try{await work();}catch(error){message.error(error instanceof Error?error.message:String(error));}
        finally{shotOperation.current=false;setShotBusy(false);}
    };
    const inspectShotBatch=()=>void runShotAction(async()=>{
        const result=await prepareShotBatch(true);
        checkedShots.current=result.signatures;setShotChecks(result.checks);
    });
    const confirmShotBatch=()=>void runShotAction(async()=>{
        const submit=async(body:Record<string,unknown>)=>{
            pendingShotConfirmation.current={path:shotBatchPath,body};
            let batch:NonNullable<typeof shotBatch>;
            try{batch=await canvasApi<NonNullable<typeof shotBatch>>(shotBatchPath,"POST",body);}
            catch(error){if(error instanceof CanvasApiError&&error.status>=400&&error.status<500)pendingShotConfirmation.current=null;throw error;}
            pendingShotConfirmation.current=null;
            if(activeProjectIdRef.current===projectId&&pageMountedRef.current){setShotBatch(batch);checkedShots.current.clear();setShotChecks([]);}
        };
        const pending=pendingShotConfirmation.current;
        if(pending?.path===shotBatchPath){await submit(pending.body);return;}
        const result=await prepareShotBatch(false,new Set(checkedShots.current.keys()));
        setShotChecks(result.checks);
        if(!result.items.length)return;
        if(activeProjectIdRef.current!==projectId||!pageMountedRef.current)throw Error("画布已切换");
        const bridge=createSqliteComfyBridge({projectId,getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
        const saved=await bridge.saveProjectNow(result.graph,result.items[0].nodeId);
        await submit({groupId:shotPanel?.groupId,expectedProjectRevision:saved.revision,idempotencyKey:crypto.randomUUID(),items:result.items});
    });
    const changeShotBatch=(action:"stop"|"choose"|"resume",shotId?:string,artifactId?:string)=>void runShotAction(async()=>{
        if(!shotBatch)return;
        let body:Record<string,unknown>={action,shotId,artifactId};
        if(action==="resume"){
            const blocked=new Set(shotBatch.items.filter(item=>(item.status==="blocked"&&!item.jobId)||
                (["failed","cancelled"].includes(item.status)&&Boolean(item.jobId))).map(item=>item.shotId));
            const inspection=await prepareShotBatch(true,blocked,shotBatch.items);
            checkedShots.current=inspection.signatures;setShotChecks(inspection.checks);
            const result=await prepareShotBatch(false,new Set(inspection.signatures.keys()),shotBatch.items);
            if(!result.items.length)return;
            if(activeProjectIdRef.current!==projectId||!pageMountedRef.current)throw Error("画布已切换");
            const bridge=createSqliteComfyBridge({projectId,getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
            const saved=await bridge.saveProjectNow(result.graph,result.items[0].nodeId);
            body={action,expectedProjectRevision:saved.revision,items:result.items};
        }
        const updated=await canvasApi<NonNullable<typeof shotBatch>>(`${shotBatchPath}/${encodeURIComponent(shotBatch.id)}/actions`,"POST",body);
        setShotBatch(updated);
    });

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, retryConfig?: typeof defaultConfig,
            taskSubmit?:AssistantTaskJobSubmit,assistantInitiated=false) => {
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const metadata=sourceNode?.metadata;
            if(mode==="video"&&metadata?.dramaShotId&&metadata.model&&!metadata.comfyMediaPreset&&!metadata.comfyWorkflowSelections?.video&&
                !modelMatchesCapability(effectiveConfig,metadata.model,"video")){
                const reason="此镜头配置的视频模型已不可用，请重新选择渠道和模型。";
                if(taskSubmit)throw Error(reason);
                message.error(reason);return;
            }
            const generationConfig = retryConfig ?? buildGenerationConfig(effectiveConfig, sourceNode, mode);
            const promptText = mode === "text" ? extractSkillMentions(prompt).text : prompt;
            const mediaPreset=resolveComfyWorkflowSelection(effectiveConfig,sourceNode,mode);
            if(mediaPreset){
                const submissionKey=projectId+":"+nodeId;
                if(sqliteModelSubmitLocksRef.current.has(submissionKey)){message.warning("该来源节点的生成任务正在提交，请勿重复点击");return}
                sqliteModelSubmitLocksRef.current.add(submissionKey);
                const submissionToken=nanoid();
                beginCanvasTextSubmission(projectId,nodeId,submissionToken,mode);
                try{
                    if(!sourceNode)throw Error("生成节点不存在");
                    if(!projectLoaded)throw Error("画布项目尚未加载完成");
                    if(!backendComfyEnabled)throw Error("ComfyUI 后端任务服务不可用");
                    if(mode==="text")throw Error("媒体 Comfy 预设只支持图片、视频或音频节点");
                    if(!globalComfyInstanceId)throw Error("请先在全局 ComfyUI 设置中选择默认实例");
                    const template=await getComfyTemplate(mediaPreset.templateId,mediaPreset.templateRevision);
                    if(!template?.mediaUseCase)throw Error("绑定的媒体预设版本不存在或缺少媒体用途配置");
                    if(template.mediaUseCase.channel!==mode)throw Error("当前预设类型与节点媒体类型不匹配");
                    const outputs=[template.mediaUseCase.primaryOutputPortId,...(template.mediaUseCase.additionalOutputPortIds??[])];
                    const bridge=createSqliteComfyBridge({projectId,getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
                    const snapshot={nodes:[...nodesRef.current],connections:[...connectionsRef.current]};
                    const comfyPrompt=buildNodeGenerationContext(nodeId,nodesRef.current,connectionsRef.current,promptText).prompt;
                    const job=await startBackendComfyWorkflowRun({bridge,projectId,workflowNode:sourceNode,...snapshot,
                        template,instanceId:mediaPreset.instanceId||globalComfyInstanceId,outputPortIds:outputs,
                        prompt:comfyPrompt,mediaBinding:mediaPreset,workflowMode:mode,
                        ...(mediaPreset.mediaMode?{generationMode:mediaPreset.mediaMode}:{}),
                        beforeSubmit:()=>assertCanvasSubmissionActive(projectId,submissionToken),
                        assistantInitiated,...(taskSubmit?{submitFrozenJob:taskSubmit}:{})});
                    sqliteGenerationJobsRef.current.set(nodeId,job.id);setRunningNodeId(nodeId);
                    trackCanvasTextJob(projectId,nodeId,job.id,job.status,submissionToken,mode);
                    message.info("ComfyUI 媒体任务已提交："+job.id);
                    monitorSqliteJobRef.current(job.id,true);
                    if(!taskSubmit&&canvasSubmissionStopped(projectId,submissionToken)){
                        await waitForCanvasNodeCancellation(projectId,nodeId);
                        await stopConfigGeneration(nodeId,job.id);
                    }
                    return {jobId:job.id};                }catch(error){if(taskSubmit)throw error;
                    const detail=error instanceof Error?error.message:String(error);
                    if(detail!=="canvas_submission_stopped")message.error(detail);}
                finally{sqliteModelSubmitLocksRef.current.delete(submissionKey);
                    finishCanvasTextSubmission(projectId,nodeId,submissionToken);}
                return;
            }
            const selectedChannel=resolveModelChannel(effectiveConfig,generationConfig.model);
            // Supported official channels always execute via SQLite. No toggle,
            // no implicit browser fallback on a failed backend/credential check.
            const selectedScript=resolveModelScript(effectiveConfig,generationConfig.model);
            const sqliteProvider=selectedScript&&mode==="video"&&selectedChannel?.apiFormat==="openai"?
                modelChannelProvider(selectedChannel,"text"):modelChannelProvider(selectedChannel,mode);
            if(!sqliteProvider||!selectedChannel){
                const reason=selectedChannel?.apiFormat==="gemini"&&mode!=="image"&&mode!=="text"?
                    "Gemini 后端目前仅支持图片生成与文本/图片问答；此模型任务未提交。":
                    mode==="video"&&selectedChannel?.apiFormat==="openai"?
                    "OpenAI Sora 视频接口已停用；请使用支持的 Ark 渠道或受限异步视频脚本。此任务未提交。":
                    "当前模型渠道没有可用的后端 JobCoordinator adapter；为了防止未经持久化的计费请求，任务未提交。";
                message.error(reason);
                return;
            }
            if(sqliteProvider&&selectedChannel){
                const submissionKey=projectId+":"+nodeId;
                if(sqliteModelSubmitLocksRef.current.has(submissionKey)){
                    message.warning("该来源节点的生成任务正在提交，请勿重复点击");
                    return;
                }
                sqliteModelSubmitLocksRef.current.add(submissionKey);
                const textSubmissionToken=nanoid();
                if(textSubmissionToken)
                    beginCanvasTextSubmission(projectId,nodeId,textSubmissionToken,mode);
                try{
                    if(!projectLoaded)throw Error("画布项目尚未加载完成");
                    await ensureSqliteModelChannelForExecution(selectedChannel,sqliteProvider);
                    assertCanvasSubmissionActive(projectId,textSubmissionToken);
                    const builtinPanel=sourceNode?getNodeDefinition(sourceNode.type)?.useBuiltinPanel:undefined;
                    const writeBack=mode==="image"&&Boolean(builtinPanel?.writeBackToSelf&&builtinPanel.mode==="image");
                    if(!sourceNode||!( ["text","config","image","audio","video"].includes(sourceNode.type)||writeBack)||
                      sourceNode.type==="image"&&mode!=="image"||
                      sourceNode.type==="audio"&&mode!=="audio"||
                      sourceNode.type==="video"&&mode!=="video")
                        throw Error("当前节点类型不支持此模型生成");
                    if(selectedScript&&mode==="video"){                        try{
                            const spec=JSON.parse(selectedScript);
                            if(spec.version!==1||typeof spec.submit!=="string"||typeof spec.poll!=="string")
                                throw Error("invalid");
                        }catch{throw Error("异步视频脚本必须使用包含 version=1、submit、poll 的 JSON 配置");}
                    }
                    if(mode!=="text"&&sourceNode.metadata?.skillBinding&&sourceNode.metadata.skillBinding.mode!=="off")
                        throw Error("Skill 目前仅支持文本模型的手动指令模式");
                    if(selectedScript&&sqliteProvider==="google_gemini")
                        throw Error("Gemini 后端暂不执行自定义模型脚本");
                    if(selectedChannel.apiFormat==="gemini"&&mode==="text"&&resolvePromptSkillBinding(prompt,sourceNode.metadata?.skillBinding))
                        throw Error("Gemini 后端暂不支持文本任务的 Skill 工具回合；任务未提交。");
                    const original=sourceNode.type===CanvasNodeType.Text?
                      sourceNode.metadata?.content?.trim():"";
                    const requestPrompt=writeBack?(builtinPanel?.promptPrefix||"")+promptText:promptText;
                    const context=buildNodeGenerationContext(nodeId,nodesRef.current,connectionsRef.current,
                      mode==="text"&&original?t("canvas.projectPage.editTextPrompt",{source:original,prompt:promptText}):requestPrompt);
                    if(mode!=="video"&&(context.referenceVideos.length||context.referenceAudios.length||
                        mode==="audio"&&context.referenceImages.length))
                        throw Error("当前仅支持图片生成/编辑与文本问答的图片参考输入；视频、音频参考请使用对应工作流");
                    let text=context.prompt.trim();
                    if(!text)throw Error("请输入生成提示词");
                    const model=modelOptionName(generationConfig.model);
                    const kind=mode as "image"|"audio"|"text"|"video";
                    const imageModelConfig=kind==="image"?selectedChannel.models.find(item=>item.name===model):undefined;
                    if(imageModelConfig){
                        const imageMode=context.referenceImages.length?"reference_edit":"text_to_image";
                        const layoutMode=imageModelConfig.mediaCapabilities?.modes.find(item=>item.id===imageMode&&item.enabled&&item.layout);
                        if(layoutMode){
                            if(layoutMode.layout?.delivery!=="prompt_json")throw Error("当前 API 图片执行器只支持将结构化 Layout 作为完整提示词传递");
                            const layoutSources=[sourceNode,...connectionsRef.current.filter(edge=>edge.toNodeId===nodeId)
                                .map(edge=>nodesRef.current.find(item=>item.id===edge.fromNodeId))
                                .filter((item):item is CanvasNodeData=>Boolean(item?.metadata?.bboxLayout))]
                                .filter((item):item is CanvasNodeData=>Boolean(item?.metadata?.bboxLayout));
                            if(layoutSources.length>1)throw Error("当前生成节点连接了多个结构化 Layout，无法确定来源");
                            const layout=layoutSources[0]?.metadata?.bboxLayout;
                            if(layout){
                                const issue=validateBboxLayout(layout);if(issue)throw Error("结构化 Layout 无效："+issue);
                                if(layoutSources[0].metadata?.size&&layoutSources[0].metadata.size!==`${layout.width}x${layout.height}`)throw Error("结构化 Layout 与保存的尺寸不一致，请重新保存布局");
                                const compiled=bboxLayoutToModelJson(layout);
                                const savedPrompt=(layoutSources[0].metadata?.composerContent??layoutSources[0].metadata?.prompt??"").trim();
                                if(savedPrompt&&savedPrompt!==compiled)throw Error("结构化 Layout 对应的提示词已被修改，请重新保存布局或关闭 Layout 能力");
                                text=compiled;
                            }
                        }
                    }
                    if(kind==="image"&&getGenerationCount(generationConfig.count)>10&&
                       ["openai","gemini"].includes(selectedChannel.apiFormat))
                        throw Error("所选官方后端一次最多生成 10 张图片；请将图片数量调至 10 张以内再提交");
                    const format=generationConfig.audioFormat;
                    if(kind==="audio"&&!["mp3","wav","flac"].includes(format))
                        throw Error("语音生成目前仅支持 MP3、WAV 或 FLAC");
                    const bridge=createSqliteComfyBridge({projectId,
                        getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
                    let skillAuthorizationId:string|undefined;
                    let skillCatalog:FrozenSqliteSkillCatalog|undefined;
                    let textMessages:import("@/features/backend-sync/sqlite-model-generation").FrozenTextTurn[]|undefined;

                    if(selectedScript&&kind==="image"&&context.referenceImages.length)
                        throw Error("自定义文生图脚本暂不支持参考图片或图片编辑");
                    if(kind==="text"){
                        if(selectedScript&&context.referenceImages.length)
                            throw Error("自定义文本脚本目前不支持图片参考输入");
                        const skillBinding=resolvePromptSkillBinding(prompt,sourceNode.metadata?.skillBinding);
                        const auto=skillBinding?.mode==="auto"?
                            await freezeSqliteSkillCatalog(skillBinding,text,projectId,bridge):null;
                        const manual=skillBinding?.mode==="manual"?
                            await resolveManualSkillContext(skillBinding,undefined,projectId):null;
                        const manualScripts=manual?.scriptSkillIds.length?
                            await freezeSqliteSkillCatalog({mode:"manual",skillIds:manual.snapshot.skillIds,
                                versionPins:manual.snapshot.versionPins},text,projectId,bridge):null;
                        skillCatalog=auto?.catalog??manualScripts?.catalog;
                        skillAuthorizationId=auto?.authorizationId??manualScripts?.authorizationId;
                        const adapted=manual?withManualSkillMessages([{role:"user",content:text}],manual):null;
                        const compiled=auto?
                            auto.catalogMessage+"\n\n<user-request>\n"+text+"\n</user-request>":
                            adapted?.[0]?.content??text;
                        if(typeof compiled!=="string")throw Error("model_text_content_invalid");
                        assertTextPromptSize(compiled);
                        textMessages=[
                            ...(generationConfig.systemPrompt.trim()?[
                                {role:"system" as const,content:generationConfig.systemPrompt.trim()}]:[]),
                            {role:"user",content:compiled}
                        ];
                    }
                    let seedanceMode:"text_to_video"|"first_frame"|"first_last_frame"|"omni_reference"|undefined;
                    let frozenReferences:Awaited<ReturnType<typeof freezeSeedanceReferences>>|undefined;
                    const standardOpenAiVideo=kind==="video"&&["openai","openai_compatible"].includes(sqliteProvider)&&!selectedScript;
                    if(standardOpenAiVideo&&(context.referenceVideos.length||context.referenceAudios.length))
                        throw Error("OpenAI 视频后端仅支持图片参考；视频或音频参考未提交");
                    if(kind==="video"&&!standardOpenAiVideo){
                        const request=makeVideoGenerationRequest(generationConfig,text,generationConfig.model,context,
                            sourceNode.metadata?.videoReferences,Boolean(selectedScript)||isNativeArkVideo(generationConfig,generationConfig.model));
                        const modelConfig=selectedChannel.models.find(entry=>entry.name===model);
                        const caps=modelConfig?capabilitiesForModel(selectedChannel,modelConfig):null;
                        if(caps&&!selectedScript)validateSeedanceRequest(request,caps);
                        if(modelConfig?.mediaCapabilities&&!selectedScript){
                            const executor={provider:sqliteProvider,kind:"video" as const,customScript:Boolean(selectedScript)};
                            const resolved=resolveMediaCapabilities(modelConfig,{kind:"video",supportedModes:supportedMediaModes(executor),supportedParameters:supportedMediaParameters(executor)});
                            const diagnostics=validateMediaRequest({mode:request.mode,references:request.references.map(ref=>({role:ref.role??(ref.kind==="image"?"reference_image":ref.kind==="video"?"reference_video":"reference_audio"),kind:ref.kind})),parameters:{duration_seconds:request.durationSeconds}},resolved);
                            if(diagnostics.length)throw Error("媒体能力校验失败："+diagnostics.map(item=>item.code+(item.role?" · "+item.role:"")).join("；"));
                        }
                        seedanceMode=request.mode;
                        if(sqliteProvider==="volcengine_ark"&&!selectedScript&&request.references.some(ref=>ref.kind==="video"&&
                            !ref.url?.startsWith("asset://"))){
                            const capability=await canvasApi<{arkAssetUploadReady:boolean}>(
                                "/api/v1/execution/capabilities");
                            if(!capability.arkAssetUploadReady)
                                throw Error("本地视频上传方舟素材库尚未配置：请配置方舟 AK/SK、素材组和 TOS Bucket 后重启后端");
                        }
                        frozenReferences=await freezeSeedanceReferences(request,bridge,
                            {customScript:Boolean(selectedScript)});
                    }
                    const job=await startSqliteModelGeneration({
                        beforeSubmit:()=>assertCanvasSubmissionActive(projectId,textSubmissionToken),
                        assistantInitiated,
                        ...(taskSubmit?{submitFrozenJob:taskSubmit}:{}),
                        projectId,sourceNodeId:nodeId,
                        nodes:[...nodesRef.current],connections:[...connectionsRef.current],
                        channelId:selectedChannel.id,channelBaseUrl:selectedChannel.baseUrl,
                        provider:sqliteProvider,
                        ...(skillAuthorizationId?{skillAuthorizationId}:{}),
                        bridge,
                        ...(kind==="image"||kind==="text"||standardOpenAiVideo?{referenceImages:context.referenceImages}:{}),
                        task:{kind,model,prompt:kind==="text"?textMessages!.at(-1)!.content:text,
                          ...(writeBack?{writeBack:true}:{}),
                          ...(selectedScript?{script:selectedScript}:{}),
                          ...(kind==="text"?{stream:sqliteProvider==="google_gemini"?false:true,messages:textMessages,
                            ...(skillCatalog?{skills:skillCatalog}:{})}:{}),
                          ...(kind==="image"?{count:getGenerationCount(generationConfig.count),size:openAiImageSize(generationConfig.size),
                            quality:["auto","low","medium","high"].includes(generationConfig.quality)?
                              generationConfig.quality:"auto"}:{}),
                          ...(kind==="audio"?{voice:generationConfig.audioVoice,format,
                            speed:Number(generationConfig.audioSpeed)||1,
                            ...(generationConfig.audioInstructions.trim()?{instructions:generationConfig.audioInstructions.trim()}:{} )}:{}),
                          ...(kind==="video"?{duration:Math.max(4,Math.min(20,Math.floor(Number(generationConfig.videoSeconds)||6))),
                            ratio:["16:9","9:16","1:1","4:3","3:4","21:9"].includes(generationConfig.videoRatio)?generationConfig.videoRatio:"adaptive",
                            resolution:["480p","720p","1080p"].includes(generationConfig.vquality)?generationConfig.vquality:
                              ["480","720","1080"].includes(generationConfig.vquality)?generationConfig.vquality+"p":"720p",
                            generateAudio:generationConfig.videoGenerateAudio!=="false",
                            watermark:generationConfig.videoWatermark==="true",
                            ...(!standardOpenAiVideo?{references:frozenReferences,...(!selectedScript?{mode:seedanceMode}:{})}:{})}:{})}
                    });
                    const fillSelectedText=kind==="text"&&sourceNode.type===CanvasNodeType.Text&&
                        !String(sourceNode.metadata?.content??"").trim();
                    message.info("模型任务已提交："+job.id+(fillSelectedText?
                        "，成功后优先填充当前空文本节点":"，完成后自动追加产物节点"));
                    if(kind==="video"){sqliteGenerationJobsRef.current.set(nodeId,job.id);setRunningNodeId(nodeId)}
                    if(textSubmissionToken)
                        trackCanvasTextJob(projectId,nodeId,job.id,job.status,textSubmissionToken,kind);
                    monitorSqliteJobRef.current(job.id,true);
                    if(!taskSubmit&&canvasSubmissionStopped(projectId,textSubmissionToken)){
                        await waitForCanvasNodeCancellation(projectId,nodeId);
                        await stopConfigGeneration(nodeId,job.id);
                    }
                    return {jobId:job.id};                }catch(error){
                    const detail=error instanceof Error?error.message:String(error);
                    if(taskSubmit)throw error;
                    if(detail==="canvas_submission_stopped")return;
                    if(detail.includes("backend_prior_job_not_terminal")){
                        message.warning("同一节点存在尚未结束的模型任务。已打开任务历史，请先核对原任务，必要时人工确认风险后结束等待。");
                        setJobHistoryOpen(true);
                    }else message.error(detail);
                }
                finally{
                    sqliteModelSubmitLocksRef.current.delete(submissionKey);
                    if(textSubmissionToken)
                        finishCanvasTextSubmission(projectId,nodeId,textSubmissionToken);
                }
                return;
            }
        },
        [backendComfyEnabled,effectiveConfig,globalComfyInstanceId,message,projectId,projectLoaded,stopConfigGeneration,t],
    );
    // Update event-driven toolbar/inspector callbacks before the painted canvas
    // accepts clicks, so they never retain the initial `projectLoaded=false`.
    useLayoutEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData, imageId?: string) => {
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? node.metadata : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, node.type === CanvasNodeType.Video && node.metadata?.videoRequest ? node : sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (node.type === CanvasNodeType.Video && isResumableSeedanceProvider(node.metadata?.videoTask?.provider) && node.metadata.videoTask.status === "succeeded" && node.metadata.videoDownloadError) {
                // Legacy Ark task IDs cannot be downloaded through the retired
                // Gateway. Do not set loading, mutate the result or resubmit.
                message.warning("旧 Ark 视频任务无法从浏览器重新下载。请检查原服务记录，保留原任务 ID；不会自动重新生成。");
                return;
            }

            // Official providers never retry through browser requestGeneration /
            // requestEdit / requestVideoGeneration. Retry means a NEW persistent
            // append-only job from the original source; keep the old result and
            // its error/history instead of silently overwriting it.
            const retryMode:CanvasNodeGenerationMode=node.type===CanvasNodeType.Text?"text":
                node.type===CanvasNodeType.Video?"video":
                node.type===CanvasNodeType.Audio?"audio":"image";
            const retryChannel=resolveModelChannel(effectiveConfig,generationConfig.model);
            if(modelChannelProvider(retryChannel,retryMode)){
                const sqliteSource=findSqliteModelRetrySource(node,nodesRef.current,connectionsRef.current);
                const retryPrompt=(
                    savedImageMetadata?.prompt||
                    node.metadata?.videoRequest?.prompt||
                    node.metadata?.prompt||
                    sqliteSource.metadata?.composerContent||
                    sqliteSource.metadata?.prompt||""
                ).trim();
                if(!retryPrompt){
                    message.warning(t("canvas.projectPage.retryPromptMissing"));
                    return;
                }
                // Historical result snapshots may carry references not present
                // in the current producer's dependency graph. Never replace
                // such a retry with an accidental text-only paid video job.
                if(node.type===CanvasNodeType.Video&&node.metadata?.videoRequest?.references?.length){
                    message.error("历史视频包含参考素材；请在原始来源节点重新确认参考素材后生成，不能直接重放旧请求");
                    return;
                }
                if(node.type===CanvasNodeType.Text&&node.metadata?.modelArtifact?.jobId){
                    const originalJobId=node.metadata.modelArtifact.jobId;
                    try{
                        await canvasApi("/api/v1/projects/"+encodeURIComponent(projectId)+
                            "/jobs/"+encodeURIComponent(originalJobId)+"/skill-audit");
                        message.warning("此结果使用了冻结 Skill 版本。请在「任务历史」中查看原任务并明确确认「使用冻结版本创建新任务」，以免误用当前 Skill。");
                        return;
                    }catch(error){
                        if(!(error instanceof Error&&"code" in error&&
                            error.code==="skill_job_not_supported")){
                            message.error("无法验证原任务 Skill 快照，已阻止自动重试："+String(error));
                            return;
                        }
                    }
                }
                if(node.type===CanvasNodeType.Text&&node.metadata?.skillRun){
                    message.error("原任务包含 Skill 运行记录；请从来源节点重新执行，不能将 Skill 重试改为普通模型请求");
                    return;
                }
                if(sqliteSource===node&&Boolean(sqliteSource.metadata?.content)&&
                   sqliteSource.type!==CanvasNodeType.Text){
                    message.error("原始生成来源节点已不存在，不能安全重试；请从上游配置节点重新生成");
                    return;
                }
                if(imageId)message.info("重试将创建新的产物节点，原批次图片保持不变");
                await handleGenerateNode(sqliteSource.id,retryMode,retryPrompt,generationConfig);
                return;
            }
            message.error("当前模型渠道没有可用的后端 JobCoordinator adapter；重试未提交。");
            return;
        },
        [effectiveConfig, handleGenerateNode, message, projectId, t],
    );

    const deleteBatchImage = useCallback((nodeId: string, imageId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if (!node?.metadata?.images?.some(image => image.id === imageId)) return;
        if (node.metadata.images.length === 1) { deleteNodes(new Set([nodeId])); return; }
        if (node.metadata.images.length <= 2) setExpandedImageNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
        setNodes((prev) => prev.map((item) => {
            if (item.id !== nodeId) return item;
            const images = item.metadata?.images?.filter((image) => image.id !== imageId) || [];
            const primary = images.find(image => image.id === item.metadata?.primaryImageId) || images[0];
            const edge = Math.max(item.width, item.height);
            const size = item.metadata?.freeResize ? { width: item.width, height: item.height } : fitNodeSize(primary.naturalWidth, primary.naturalHeight, edge, edge);
            return { ...item, ...size,
                position: { x: item.position.x + (item.width-size.width)/2, y: item.position.y + (item.height-size.height)/2 },
                metadata: { ...item.metadata, images, count: images.length, primaryImageId: primary.id,
                    content: primary.content, storageKey: primary.storageKey, naturalWidth: primary.naturalWidth,
                    naturalHeight: primary.naturalHeight, bytes: primary.bytes, mimeType: primary.mimeType, status: primary.status } };
        }));
    }, [deleteNodes]);

    const retryBatchImage = useCallback((node: CanvasNodeData, imageId: string) => void handleRetryNode(node, imageId), [handleRetryNode]);

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.emptyTextImage"));
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    ...(!effectiveConfig.comfyWorkflowDefaults?.image?{model:effectiveConfig.imageModel||effectiveConfig.model}:{}),
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, t],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage) => {
            const storedImage = image.storageKey ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" } : await uploadImage(image.dataUrl);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = fitNodeSize(meta.width, meta.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string, title?: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, center, { content: text, status: NODE_STATUS_SUCCESS }),
                title: title || text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        async (payload: InsertAssetPayload) => {
            try {
                if (payload.kind === "text") {
                    insertAssistantText(payload.content, payload.title);
                } else if (payload.kind === "video") {
                    // Assets may still live in the legacy Asset library. Ingest
                    // explicitly when INSERTING into the SQLite-owned canvas.
                    const original = payload.storageKey && !isCanvasCasKey(payload.storageKey)
                        ? await getMediaBlob(payload.storageKey) : null;
                    const media = payload.storageKey && isCanvasCasKey(payload.storageKey)
                        ? { storageKey: payload.storageKey, url: canvasCasUrl(payload.storageKey)!, width: payload.width, height: payload.height }
                        : await uploadCanvasMedia(original || payload.url, "video");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                    const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                    const nextSize = fitNodeSize(media.width || spec.width, media.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) => [...prev, {
                        id, type: CanvasNodeType.Video, title: payload.title,
                        position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width, height: nextSize.height,
                        metadata: { content: media.url, storageKey: media.storageKey, status: NODE_STATUS_SUCCESS,
                            naturalWidth: media.width, naturalHeight: media.height },
                    }]);
                    setSelectedNodeIds(new Set([id]));
                } else {
                    const original = payload.storageKey && !isCanvasCasKey(payload.storageKey)
                        ? await getImageBlob(payload.storageKey) : null;
                    const image = payload.storageKey && isCanvasCasKey(payload.storageKey)
                        ? { storageKey: payload.storageKey, url: canvasCasUrl(payload.storageKey)! }
                        : await uploadImage(original || payload.dataUrl);
                    await insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title,
                        dataUrl: image.url, storageKey: image.storageKey });
                }
                setAssetPickerOpen(false);
            } catch (error) {
                message.error("导入画布媒体失败，未写入节点："+String(error));
            }
        },
        [insertAssistantImage, insertAssistantText, message, screenToCanvas, size.height, size.width],
    );

    // Memoize every callback and render function passed to CanvasNode.
    // CanvasNode uses React.memo, but new prop references would invalidate it on every render and rerender every node
    // during click, hover, or viewport changes, which is especially expensive for Markdown. These useCallback values
    // and their memoized map/handler dependencies remain stable during interaction, so unchanged nodes do not rerender.
    const handleNodeTitleEditingChange = useCallback((nodeId: string, editing: boolean) => {
        setEditingNodeTitleId((current) => nextTitleEditingNodeId(current, nodeId, editing));
    }, []);

    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData, imageId?: string) => {
        setPreviewNodeId(node.id);
        setPreviewImageId(imageId || null);
    }, []);
    const handleNodeRetry = useCallback((node: CanvasNodeData) => void handleRetryNode(node), [handleRetryNode]);
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        if (isNativeTextEditorTarget(event.target)) {
            // Native editor menu supports Paste/Cut/Copy and undo without
            // navigator.clipboard.readText(), even if clipboard read is denied.
            event.stopPropagation();
            setContextMenu(null);
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);


    const monitorSqliteJob=useCallback((jobId:string,notifyOnMaterialization=false)=>{
        if(sqliteJobWatchesRef.current.has(jobId))return;
        const controller=new AbortController();
        sqliteJobWatchesRef.current.set(jobId,controller);
        let lastSkillRound=-1;
        let recentText="";
        const progressKey="sqlite-text-"+jobId;
        void watchSqliteComfyJob({
            projectId,jobId,signal:controller.signal,
            notifyOnMaterialization,
            getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current}),
            applyGraph:graph=>{
                if(activeProjectIdRef.current!==projectId||!pageMountedRef.current)return;
                nodesRef.current=graph.nodes;connectionsRef.current=graph.connections;
                setNodes(graph.nodes);setConnections(graph.connections);
            },
            onTextDelta:delta=>{
                if(controller.signal.aborted||activeProjectIdRef.current!==projectId)return;
                updateCanvasTextJob(projectId,jobId,"running");
                recentText=(recentText+delta).slice(-512);
                message.open({key:progressKey,type:"loading",duration:0,
                    content:"文本生成中："+recentText.slice(-120)});
            },
            onSkillText:(delta,round)=>{
                if(controller.signal.aborted||activeProjectIdRef.current!==projectId)return;
                updateCanvasTextJob(projectId,jobId,"running");
                if(round!==lastSkillRound){recentText="";lastSkillRound=round;}
                recentText=(recentText+delta).slice(-512);
                message.open({key:progressKey,type:"loading",duration:0,
                    content:"Skill 第 "+(round+1)+" 轮模型响应："+recentText.slice(-120)});
            },
            onSkillTool:event=>{
                if(controller.signal.aborted||activeProjectIdRef.current!==projectId)return;
                if(event.name==="run_skill_script"&&event.status==="failed"){
                    const detail=event.result?.stderr?.trim()||("退出码："+String(event.result?.exit_code??"未知"));
                    message.open({key:progressKey,type:"error",duration:8,
                        content:"Skill 脚本失败："+detail.slice(-240)});
                    return;
                }
                if(event.name==="run_skill_script"&&event.status==="completed"){
                    const output=event.result?.stdout?.trim();
                    message.open({key:progressKey,type:"loading",duration:0,
                        content:"Skill 脚本已完成"+(output?"："+output.slice(-100):"")});
                    return;
                }
                message.open({key:progressKey,type:"loading",duration:0,
                    content:"Skill "+event.name+"："+(event.status==="completed"?"已完成":"执行中")});
            },
            onComfyLive:(event,job)=>{
                if(controller.signal.aborted||activeProjectIdRef.current!==projectId)return;
                if(job.projectId!==projectId||!job.targetNodeId)return;
                if(observedShotJobs.current.has(job.id)||nodesRef.current.some(node=>node.id===job.targetNodeId&&node.type===COMFY_WORKFLOW_MOCK_TYPE))
                    observeCanvasComfyLive(projectId,job.targetNodeId,job.id,event);
            },
            onStatus:(status,details,job)=>{
                if(controller.signal.aborted||activeProjectIdRef.current!==projectId)return;
                const targetKind=job?.targetNodeId?nodesRef.current.find(node=>node.id===job.targetNodeId)?.type:undefined;
                const shotNodeId=job?.targetNodeId;
                const isShotJob=Boolean(shotNodeId&&observedShotJobs.current.has(jobId));
                const videoShot=isShotJob&&(targetKind===CanvasNodeType.Video||targetKind===CanvasNodeType.Config);
                const sourceKind=videoShot?"video":job?.modelKind??([CanvasNodeType.Image,CanvasNodeType.Video,CanvasNodeType.Audio,
                    CanvasNodeType.Text].includes(targetKind as CanvasNodeType)?targetKind:undefined);
                if(isShotJob&&shotNodeId&&job&&targetKind){
                    const previous=getCanvasComfyExecution(shotNodeId);
                    if(isComfyRunActive(status)&&previous?.runId!==jobId&&
                       (!isComfyRunActive(previous?.status)||Boolean(previous?.runId&&(previous.startedAt??0)<=job.createdAt))){
                        setCanvasComfyExecution(projectId,shotNodeId,{runId:jobId,status,startedAt:job.createdAt});
                    }
                    if(videoShot&&isComfyRunActive(status)){
                        trackCanvasTextJob(projectId,shotNodeId,jobId,status,undefined,"video");
                        sqliteGenerationJobsRef.current.set(shotNodeId,jobId);
                    }
                }
                updateCanvasTextJob(projectId,jobId,canvasModelExecutionPhase(status,sourceKind));
                if(job?.targetNodeId&&(isShotJob||targetKind===COMFY_WORKFLOW_MOCK_TYPE)) {
                    observeCanvasComfyExecution(projectId,job.targetNodeId,{
                        runId:job.id,status:job.status,startedAt:job.createdAt,
                        ...(job.status==="failed"&&details?{error:details}:{})
                    });
                }
                if(status==="unavailable")
                    markCanvasComfyRunUnobservable(projectId,jobId,details);
                if(["succeeded","failed","cancelled","submission_unknown","blocked_credential","materialized","blocked","unavailable","needs_refresh"].includes(status))
                    message.destroy(progressKey);
                if(["succeeded","failed","cancelled","submission_unknown","blocked_credential"].includes(status)){
                    for(const [sourceId,activeJobId] of sqliteGenerationJobsRef.current){
                        if(activeJobId!==jobId)continue;
                        sqliteGenerationJobsRef.current.delete(sourceId);
                        setRunningNodeId(current=>current===sourceId?null:current);
                    }
                }
                if(status==="materialized")message.success("任务产物已写入画布");
                else if(status==="blocked"||status==="unavailable"||status==="needs_refresh") {
                    // Historical recovery is best-effort: edited/deleted artifacts
                    // must not produce one warning per old job on every reload.
                    // Keep the merge guard; only current task conflicts need a toast.
                    if(status!=="needs_refresh"||notifyOnMaterialization)
                        message.open({key:"sqlite-artifact-warning-"+projectId,type:"warning",
                            content:status==="needs_refresh"
                                ?"任务产物已保存；画布有新的修改，未自动合并。可在任务记录中查看。"
                                :"后端任务产物需要检查："+(details??status)});
                }
                else if(status==="failed")
                    message.error("后端任务："+status);
                else if(status==="cancelled")message.info("任务已停止");
            }
        }).finally(()=>{
            finishCanvasTextJob(projectId,jobId);
            message.destroy(progressKey);
            if(sqliteJobWatchesRef.current.get(jobId)===controller)
                sqliteJobWatchesRef.current.delete(jobId);
        });
    },[message,projectId]);

    useEffect(()=>{monitorSqliteJobRef.current=monitorSqliteJob},[monitorSqliteJob]);

    // A route change must never carry another project’s cancel target.
    useEffect(()=>()=>{sqliteGenerationJobsRef.current.clear();observedShotJobs.current.clear();},[projectId]);

    // Refreshing the page must recover already-submitted jobs from SQLite,
    // including succeeded jobs whose materialization has not completed.
    useEffect(()=>{
        if(!projectLoaded)return;
        let cancelled=false;
        void canvasApi<{jobs:Array<{id:string;projectId:string|null;targetNodeId?:string|null;status:string;modelKind?:string;adapterKind?:string;createdAt?:number;isDramaSketch?:boolean}>}>(
            "/api/v1/jobs/snapshot"
        ).then(snapshot=>{
            if(cancelled)return;
            const active=snapshot.jobs.filter(job=>job.projectId===projectId&&
                !["succeeded","failed","cancelled"].includes(job.status));
            // Restore cancel actions after reload from authoritative SQLite,
            // not browser storage. Running cloud tasks may report not queued.
            // Recover Comfy animation directly from the backend's active jobs.
            // Choose the newest one per workflow and do not persist UI phases.
            const workflows=new Map(nodesRef.current.filter(node=>node.type===COMFY_WORKFLOW_MOCK_TYPE||Boolean(node.metadata?.comfyMediaPreset))
                .map(node=>[node.id,node]));
            for(const job of active.filter(job=>job.adapterKind==="comfy"&&job.targetNodeId&&workflows.has(job.targetNodeId))
                .sort((a,b)=>(a.createdAt??0)-(b.createdAt??0))) {
                const workflow=workflows.get(job.targetNodeId!)!;
                const previewEnabled=Boolean(workflow.metadata?.comfyWorkflow?.previewBinding);
                setCanvasComfyExecution(projectId,job.targetNodeId!,{runId:job.id,status:job.status,startedAt:job.createdAt,previewEnabled});
                const ref=workflow.metadata?.comfyWorkflow??workflow.metadata?.comfyMediaPreset;
                if(ref?.templateId&&ref.templateRevision){
                    void getComfyTemplate(ref.templateId,ref.templateRevision).then(template=>{
                        const current=getCanvasComfyExecution(job.targetNodeId!);
                        if(activeProjectIdRef.current===projectId&&current?.runId===job.id&&Boolean(template?.previewBinding)&&!current.previewEnabled)
                            setCanvasComfyExecution(projectId,job.targetNodeId!,{...current,previewEnabled:true});
                    }).catch(()=>{});
                }
            }
            for(const job of active.filter(job=>job.adapterKind==="comfy"&&job.targetNodeId&&
                nodesRef.current.some(node=>node.id===job.targetNodeId&&node.metadata?.comfyMediaPreset))) {
                sqliteGenerationJobsRef.current.set(job.targetNodeId!,job.id);setRunningNodeId(current=>current??job.targetNodeId!);
            }
            for(const job of active){
                if(job.isDramaSketch||!["image","text","video","audio"].includes(job.modelKind??"")||!job.targetNodeId||
                   !nodesRef.current.some(node=>node.id===job.targetNodeId))continue;
                trackCanvasTextJob(projectId,job.targetNodeId,job.id,job.status,undefined,job.modelKind as "image"|"text"|"video"|"audio");
            }
            for(const job of active){
                if(job.modelKind!=="video"||!job.targetNodeId||
                  !nodesRef.current.some(node=>node.id===job.targetNodeId))continue;
                sqliteGenerationJobsRef.current.set(job.targetNodeId,job.id);
                setRunningNodeId(current=>current??job.targetNodeId!);
            }
            // A historical succeeded task may still await Materializer, but do
            // not start thousands of pollers for completed lifetime history.
            const recent=snapshot.jobs.filter(job=>job.projectId===projectId&&
                job.status==="succeeded"&&
                !nodesRef.current.some(node=>node.metadata?.comfyArtifact?.runId===job.id||node.metadata?.modelArtifact?.jobId===job.id))
                .slice(-40);
            for(const job of active)monitorSqliteJob(job.id,true);
            for(const job of recent)monitorSqliteJob(job.id);
        }).catch(()=>{});
        return ()=>{cancelled=true};
    },[projectLoaded,monitorSqliteJob,projectId]);

    // Both the node toolbar and inspector submit through one durable path.
    // A synchronous per-node lock covers template lookup, staging and the HTTP request.

    // One SQLite JobCoordinator path for toolbar and inspector. No V2 fallback.
    const executeComfyWorkflow=useCallback(async(nodeId:string,taskSubmit?:AssistantTaskJobSubmit,assistantInitiated=false):Promise<ComfyRunState>=>{
        const key=projectId+":"+nodeId;
        if(comfyExecuteLocksRef.current.has(key))
            throw new Error("该工作流正在提交，请勿重复点击");
        comfyExecuteLocksRef.current.add(key);
        if(activeProjectIdRef.current===projectId)
            setCanvasComfyExecution(projectId,nodeId,{status:"submitting"});
        try{
            if(!projectLoaded)throw new Error("画布尚未加载完成");
            if(!globalComfyInstanceId)throw new Error("请先在全局 ComfyUI 设置中选择默认实例");
            if(!backendComfyEnabled)
                throw new Error("任务调度服务不可用：请启动并配置本地 ComfyUI 后端；不会回退旧 V2 执行");
            const snapshot={nodes:nodesRef.current,connections:connectionsRef.current};
            const workflowNode=snapshot.nodes.find(node=>node.id===nodeId);
            if(!workflowNode||workflowNode.type!==COMFY_WORKFLOW_MOCK_TYPE)
                throw new Error("工作流节点不存在");
            const binding=workflowNode.metadata?.comfyWorkflow;
            if(!binding?.templateId||!binding.templateRevision)
                throw new Error("请先在工作流参数面板绑定预设模板");
            const template=await getComfyTemplate(binding.templateId,binding.templateRevision);
            if(!template)throw new Error("绑定的工作流模板版本不存在");
            setCanvasComfyExecution(projectId,nodeId,{status:"submitting",previewEnabled:Boolean(template.previewBinding)});
            const outputs=template.ports.filter(port=>port.direction==="source"&&
                !!port.capture?.adapterId&&port.capture.kind!=="none");
            if(!outputs.length)throw new Error("工作流没有可捕获的输出端口");
            if(activeProjectIdRef.current!==projectId||!pageMountedRef.current)
                throw new Error("画布已切换，停止提交");
            const bridge=createSqliteComfyBridge({
                projectId,getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})
            });
            const job=await startBackendComfyWorkflowRun({
                bridge,projectId,workflowNode,...snapshot,template,
                instanceId:globalComfyInstanceId,outputPortIds:outputs.map(port=>port.id),assistantInitiated,
                ...(taskSubmit?{submitFrozenJob:taskSubmit}:{})
            });
            if(activeProjectIdRef.current===projectId&&pageMountedRef.current){
                setCanvasComfyExecution(projectId,nodeId,{runId:job.id,status:job.status,startedAt:job.createdAt,previewEnabled:Boolean(template.previewBinding)});
                message.info("生成任务已提交："+job.id+"。完成后自动恢复产物节点。");
                monitorSqliteJob(job.id,true);
            }
            return {runId:job.id,status:job.status,workflowNodeId:nodeId,artifacts:[]};
        }catch(error){
            if(activeProjectIdRef.current===projectId&&pageMountedRef.current)
                setCanvasComfyExecution(projectId,nodeId,{
                    status:"failed",error:error instanceof Error?error.message:String(error)
                });
            throw error;
        }finally{comfyExecuteLocksRef.current.delete(key)}
    },[backendComfyEnabled,globalComfyInstanceId,message,monitorSqliteJob,projectId,projectLoaded]);


    const cancelComfyWorkflow=useCallback(async(nodeId:string):Promise<boolean>=>{
        const execution=getCanvasComfyExecution(nodeId);
        if(!execution?.runId||!["queued","preparing","running"].includes(execution.status)){
            message.warning("当前工作流尚无可停止的后端任务");
            return false;
        }
        const {runId}=execution;
        setCanvasComfyExecution(projectId,nodeId,{runId,status:"cancelling"});
        try{
            const job=await canvasApi<{id:string;projectId:string|null;targetNodeId:string|null;status:string}>(
                "/api/v1/jobs/"+encodeURIComponent(runId));
            if(job.projectId!==projectId||job.targetNodeId!==nodeId||job.id!==runId)
                throw Error("工作流任务与当前画布不匹配");
            const result=await canvasApi<{cancelled:boolean;reason?:string}>(
                "/api/v1/jobs/"+encodeURIComponent(runId)+"/cancel","POST",{});
            if(result.cancelled){
                setCanvasComfyExecution(projectId,nodeId,{runId,status:"cancelled"});
                message.success("已向 ComfyUI 发出指定任务的停止请求");
                return true;
            }
            const current=await canvasApi<{status:string}>("/api/v1/jobs/"+encodeURIComponent(runId));
            setCanvasComfyExecution(projectId,nodeId,{runId,status:current.status});
            message.warning("无法确认停止该工作流："+(result.reason??"任务可能已完成或正在执行"));
            return false;
        }catch(error){
            const current=await canvasApi<{status:string}>("/api/v1/jobs/"+encodeURIComponent(runId))
                .catch(()=>null);
            setCanvasComfyExecution(projectId,nodeId,{runId,status:current?.status??"unavailable"});
            message.error("停止工作流失败："+(error instanceof Error?error.message:String(error)));
            return false;
        }
    },[message,projectId]);

    // Reuse the node's durable generation paths; AI only orchestrates existing UI commands.
    const executeAssistantNodeActions=useCallback(async(
        raw:unknown,refs:ReadonlyMap<string,string>,signal:AbortSignal,
        taskContext?:AssistantTaskJobContext
    ):Promise<{submitted:number;jobIds:string[]}>=>{
        if(!projectLoaded||activeProjectIdRef.current!==projectId||!pageMountedRef.current)
            throw Error("当前画布已切换或尚未加载，未执行生成");
        if(!Array.isArray(raw))throw Error("生成操作格式无效");
        const actions=raw.filter((action):action is AssistantExecutionAction=>
            action?.type==="run_node"||action?.type==="run_workflow");
        if(actions.some(action=>action.type==="run_workflow"&&action.inputFromPrevious)&&
            !taskContext?.runSequenceId)
            throw Error("引用上一项生成产物只能用于受控 Task 顺序计划，不能直接执行工作流");
        const planned=planAssistantNodeRuns(nodesRef.current,actions,refs);
        if(taskContext&&planned.length!==1)
            throw Error("Task 本轮仅支持冻结一个生成 Step；多个生成目标请分轮提交，不会绕过 Task 直接运行");
        const keys=planned.map(plan=>projectId+":"+plan.nodeId);
        if(keys.some(key=>assistantExecuteLocksRef.current.has(key))||
            planned.some(plan=>getCanvasTextExecution(plan.nodeId)||
                sqliteModelSubmitLocksRef.current.has(projectId+":"+plan.nodeId)||
                comfyExecuteLocksRef.current.has(projectId+":"+plan.nodeId)||
                ["queued","preparing","running","submitting","cancelling"].includes(
                    getCanvasComfyExecution(plan.nodeId)?.status??"")))
            throw Error("目标节点有正在提交或运行的任务，请先等待或停止后重试");
        keys.forEach(key=>assistantExecuteLocksRef.current.add(key));
        const jobIds:string[]=[];
        try{
            for(const [index,plan] of planned.entries()){
                if(signal.aborted||activeProjectIdRef.current!==projectId||!pageMountedRef.current)
                    throw Error("已停止后续生成请求");
                if(getCanvasTextExecution(plan.nodeId))
                    throw Error("目标节点正在生成，请勿重复提交");
                const current=planAssistantNodeRuns(nodesRef.current, [{
                    type:plan.kind==="workflow"?"run_workflow":"run_node",
                    nodeId:plan.nodeId,...(plan.kind==="node"?{mode:plan.mode}:{})
                } as AssistantExecutionAction]);
                if(current[0]?.prompt!==plan.prompt)
                    throw Error("节点提示词在生成前已变更，请重新发送指令");
                const taskSubmit:AssistantTaskJobSubmit|undefined=taskContext?
                    payload=>submitAssistantTaskFrozenJob({
                        projectId,context:taskContext,actionIndex:taskContext.runIndex??index,payload,signal
                    }):undefined;
                let jobId:string;
                if(plan.kind==="workflow"){
                    const job=await executeComfyWorkflow(plan.nodeId,taskSubmit,true);
                    if(!job.runId)throw Error("工作流未返回任务 ID");
                    jobId=job.runId;
                }else{
                    const job=await handleGenerateNode(plan.nodeId,plan.mode!,plan.prompt!,undefined,taskSubmit,true);
                    if(!job?.jobId)throw Error("模型任务未成功提交，请查看节点错误和任务历史");
                    jobId=job.jobId;
                }
                jobIds.push(jobId);
                if(signal.aborted){
                    if(taskContext)throw Error("Task Job 已持久入队："+jobId+"；停止聊天不会自动取消该任务，请在任务历史查看");
                    if(plan.kind==="workflow")await cancelComfyWorkflow(plan.nodeId);
                    else await stopConfigGeneration(plan.nodeId,jobId);
                    throw Error("生成提交后收到停止请求，已尝试停止对应后端任务");
                }
            }
            return {submitted:jobIds.length,jobIds};
        }catch(error){
            if(jobIds.length)
                throw Error("已有 "+jobIds.length+" 项任务提交至后端（任务 ID："+jobIds.join("、")+
                    "）；后续执行中断："+(error instanceof Error?error.message:String(error)));
            throw error;
        }finally{
            keys.forEach(key=>assistantExecuteLocksRef.current.delete(key));
        }
    },[cancelComfyWorkflow,executeComfyWorkflow,handleGenerateNode,projectId,projectLoaded,stopConfigGeneration]);

    // P3.4b2: full editor is a single page-level workspace, never a child of
    // a culled/LOD canvas node. This is the only path that hydrates full bodies.
    const openCreativeWorkspace=useCallback(async(nodeId:string,focus?:DramaWorkspaceFocus,guard?:()=>void)=>{
        const target=nodesRef.current.find(node=>node.id===nodeId);
        if(!target||!["drama:source","drama:assets","drama:episodes","drama:storyboard"].includes(target.type))
            throw Error("创作节点不存在");
        const request=++creativeWorkspaceRequestRef.current;
        await ensureCreativeNodesLoaded(projectId,[nodeId]);
        if(creativeWorkspaceRequestRef.current===request){
            const hydrated=target.type==="drama:assets"?useCanvasStore.getState().openProject(projectId)?.nodes.find(node=>node.id===nodeId):undefined;
            const assetDraft=hydrated?readAssetDraft(hydrated.metadata?.dramaDraft||hydrated.metadata?.dramaConfirmed||hydrated.metadata?.content||""):undefined;
            guard?.();
            if(guard&&focus?.assetId&&(!assetDraft?.assets.some(asset=>asset.id===focus.assetId&&(!focus.variantId||asset.variants?.some(v=>v.id===focus.variantId)))))throw Error("对应资产或造型已不存在，请先检查资产规划。");
            activeStoryEditorRef.current=target.type==="drama:source"?nodeId:null;
            setCreativeWorkspaceFocus(hydrated?{...focus,assetDirectory:selectAssetDirectory(assetDraft?.assets??[],focus?.assetId,focus?.variantId)}:focus??{});
            setCreativeWorkspaceNodeId(nodeId);
        }
    },[projectId]);
    const generateDramaSketch=useCallback(async(source:import("@/types/backend-contracts").DramaSketchSource,prompt:string)=>{
        if(!projectLoaded)throw Error("画布项目尚未加载完成");
        const lock=JSON.stringify([projectId,source.storyboardNodeId,source.episodeId,source.shotId]);
        if(sqliteModelSubmitLocksRef.current.has(lock))throw Error("该镜头已有草图任务正在提交");
        sqliteModelSubmitLocksRef.current.add(lock);
        try{
            await awaitCanvasStorePersistence(projectId);
            const bridge=createSqliteComfyBridge({projectId,
                getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current})});
            const defaultWorkflow=effectiveConfig.comfyWorkflowDefaults?.image;
            if(defaultWorkflow){
                const instanceId=globalComfyInstanceId;
                if(!instanceId)throw Error("请先在全局 ComfyUI 设置中选择默认实例");
                const template=await getComfyTemplate(defaultWorkflow.templateId,defaultWorkflow.templateRevision);
                if(template?.mediaUseCase?.channel!=="image")throw Error("默认 ComfyUI 生图工作流不可用");
                const overrides=dramaSketchComfyOverrides(template);
                const mediaBinding={...defaultWorkflow,overrides,slots:{}};
                const dimensions=resolveComfyMediaDimensions(template,mediaBinding);
                if(dimensions?dimensions.width*3!==dimensions.height*2:!Object.keys(overrides).length)
                    throw Error("默认 ComfyUI 生图工作流无法设置 2:3 画幅");
                const workflowNode=nodesRef.current.find(node=>node.id===source.storyboardNodeId);
                if(!workflowNode)throw Error("分镜节点已删除");
                const job=await startBackendComfyWorkflowRun({bridge,projectId,workflowNode,
                    nodes:[...nodesRef.current],connections:[...connectionsRef.current],template,instanceId,
                    outputPortIds:[template.mediaUseCase.primaryOutputPortId],prompt,mediaBinding,
                    workflowMode:"image",generationMode:"text_to_image",dramaSketch:source});
                monitorSqliteJobRef.current(job.id,true);
                return job;
            }
            const config=buildGenerationConfig(effectiveConfig,undefined,"image");
            const channel=resolveModelChannel(effectiveConfig,config.model);
            const provider=modelChannelProvider(channel,"image");
            if(!channel||!provider)throw Error("请配置支持后端文生图的图片模型");
            const script=resolveModelScript(effectiveConfig,config.model);
            await ensureSqliteModelChannelForExecution(channel,provider);
            const job=await startSqliteModelGeneration({projectId,sourceNodeId:source.storyboardNodeId,
                nodes:[...nodesRef.current],connections:[...connectionsRef.current],channelId:channel.id,
                channelBaseUrl:channel.baseUrl,provider,bridge,dramaSketch:source,
                task:{kind:"image",model:modelOptionName(config.model),prompt,count:1,size:openAiImageSize("2:3"),
                    quality:["auto","low","medium","high"].includes(config.quality)?config.quality:"auto",
                    ...(script?{script}:{})}});
            monitorSqliteJobRef.current(job.id,true);
            return job;
        }finally{
            sqliteModelSubmitLocksRef.current.delete(lock);
        }
    },[projectId,projectLoaded,effectiveConfig,globalComfyInstanceId]);

    const renderNodePanel = useCallback(
        (panelNode: CanvasNodeData,workspaceMode=false,workspaceTab:DramaWorkspaceTab="editor",focus:DramaWorkspaceFocus={},onPendingChange?:WorkspacePendingRegistration) => {
            if (panelNode.type === "drama:source") return null;
            const pipelineSource = (() => {
                if (!isDramaPipelineNode(panelNode.type)) return undefined;
                const pipelineNodes = new Map(nodes.filter(item => isDramaPipelineNode(item.type)).map(item => [item.id, item]));
                const visited = new Set([panelNode.id]);
                const pending = [panelNode.id];
                while (pending.length) {
                    const id = pending.pop();
                    for (const edge of connections) {
                        if (edge.toNodeId !== id || visited.has(edge.fromNodeId)) continue;
                        const parent = pipelineNodes.get(edge.fromNodeId);
                        if (!parent) continue;
                        if (parent.type === "drama:source") return parent;
                        visited.add(parent.id);
                        pending.push(parent.id);
                    }
                }
            })();
            const ratio = pipelineSource?.metadata?.videoRatio;
            const publishedVisual=pipelineSource?.metadata?.dramaConfirmedVisual;
            const style = [(publishedVisual?.visualStyle??pipelineSource?.metadata?.dramaFilmStyle)?.trim(),
                ...Object.entries(publishedVisual?.artDirection??pipelineSource?.metadata?.dramaArtDirection??{}).filter(([,value])=>value.trim())
                    .map(([key,value])=>`${({palette:"色彩",lighting:"光影",characterDesign:"角色设计",anchors:"一致性锚点"} as Record<string,string>)[key]}：${value}`),
            ].filter(Boolean).join("\n");
            const directAssets = panelNode.type === "drama:storyboard" ? nodes.find(item => item.type === "drama:assets" &&
                connections.some(edge => edge.fromNodeId === item.id && edge.toNodeId === panelNode.id)) : undefined;
            return Object.values(DRAMA_PIPELINE_NODE_TYPES).includes(panelNode.type) ? <Suspense fallback={<p role="status" className="p-3">正在加载创作编辑器…</p>}><DramaPipelineNodePanel key={panelNode.id} node={panelNode} projectId={projectId} workspaceMode={workspaceMode} workspaceTab={workspaceTab} onPendingChange={onPendingChange} initialEpisodeId={focus.episodeId} initialShotId={focus.shotId}
                onGenerateSketch={panelNode.type==="drama:storyboard"?generateDramaSketch:undefined}
                legacyAssetPlanning={panelNode.type === "drama:assets" && connections.some(edge => edge.fromNodeId === panelNode.id &&
                    nodes.some(item => item.id === edge.toNodeId && item.type === "drama:asset_references"))}
                mergedReferences={directAssets?.metadata?.dramaAssetReferences}
                assetUsage={panelNode.type==="drama:assets"?buildDramaAssetUsage(panelNode.id,nodes,connections):{}}
                supplementalEpisodes={panelNode.type==="drama:assets"&&pipelineSource?nodes.filter(item=>
                    item.type==="drama:episodes"&&connections.some(edge=>edge.fromNodeId===pipelineSource.id&&edge.toNodeId===item.id))
                    .flatMap(item=>readEpisodeDraft(item.metadata?.dramaConfirmed??"")?.episodes??[]):[]}
                onPickCanvasImage={onPick => {
                    if(workspaceMode)setCreativeWorkspaceNodeId(null);
                    startNodeReferenceSelection(panelNode.id,onPick);
                }}
                productionStyle={style}
                productionContext={[ratio && `视频画幅：${ratio}`, style && `影片风格：${style}`].filter(Boolean).join("\n")}
                upstreamText={nodes.find(item => item.type === "drama:source" && connections.some(edge => edge.fromNodeId === item.id && edge.toNodeId === panelNode.id))?.metadata?.dramaConfirmed}
                upstreamArtifacts={nodes.filter(item => item.type !== "drama:source" && connections.some(edge => edge.fromNodeId === item.id && edge.toNodeId === panelNode.id)).flatMap(item => item.metadata?.dramaConfirmed ? [item.metadata.dramaConfirmed] : [])}
                confirmedAssetPlan={directAssets?.metadata?.dramaConfirmed}
                savedAssetReferences={directAssets ? nodes.find(item => item.type === "drama:asset_references" &&
                    connections.some(edge => edge.fromNodeId === directAssets.id && edge.toNodeId === item.id))
                    ?.metadata?.dramaDraft : undefined}
                videoConfigs={panelNode.type === "drama:storyboard" ? findDramaVideoConfigs(panelNode.id, nodes, connections) : undefined}
                onLocateVideoAsset={workspaceMode&&directAssets&&!connections.some(edge=>edge.fromNodeId===directAssets.id&&nodes.some(item=>item.id===edge.toNodeId&&item.type==="drama:asset_references"))?async(assetId,variantId,guard)=>{
                    guard?.();
                    await awaitCanvasStorePersistence(projectId);
                    guard?.();
                    await openCreativeWorkspace(directAssets.id,{assetId,variantId},guard);
                }:undefined}
                onOpenVideoConfig={id => {
                    if(workspaceMode)setCreativeWorkspaceNodeId(null);
                    setSelectedNodeIds(new Set([id]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(id);
                }}
                onReviewVideoConfig={(id,input)=>{
                    const current=nodesRef.current.find(node=>node.id===id);
                    if(!current)throw Error("视频配置已删除");
                    return reviewDramaVideoConfig(current,input,nodesRef.current,connectionsRef.current);
                }}
                onRefreshVideoConfig={async(id,input,fields)=>{
                    const source=nodesRef.current.find(node=>node.id===panelNode.id);
                    const current=nodesRef.current.find(node=>node.id===id);
                    if(!source||!current)throw Error("视频配置已删除");
                    const executionKey=projectId+":"+id;
                    if(runningNodeId===id||sqliteGenerationJobsRef.current.has(id)||sqliteModelSubmitLocksRef.current.has(executionKey)||comfyExecuteLocksRef.current.has(executionKey)||assistantExecuteLocksRef.current.has(executionKey)||getCanvasTextExecution(id)||["queued","preparing","running","submitting","cancelling"].includes(getCanvasComfyExecution(id)?.status??"")||Array.from(generationRequestsRef.current.values()).some(req=>req.originNodeId===id||req.runningNodeId===id||req.targetNodeId===id))
                        throw Error("视频配置正在生成，请等待任务结束");
                    const graph=applyDramaVideoConfigReview(source,input,id,nodesRef.current,connectionsRef.current,fields,style);
                    nodesRef.current=graph.nodes;connectionsRef.current=graph.connections;
                    setNodes(graph.nodes);setConnections(graph.connections);
                    updateProject(projectId,{nodes:graph.nodes,connections:graph.connections});
                    try{await awaitCanvasStorePersistence(projectId);}catch{throw Error("配置已在本地更新，但保存失败，请重试保存。");}
                }}
                imageNodes={nodes.filter(item => item.type === CanvasNodeType.Image)}
                onCreateReferenceConfig={(assetName, prompt) => {
                    if(workspaceMode)setCreativeWorkspaceNodeId(null);
                    const imagePrompt = [prompt, style && `影片风格：${style}`, ratio && `画幅：${ratio}`].filter(Boolean).join("\n");
                    const configNode = createCanvasNode(CanvasNodeType.Config,
                        {x:panelNode.position.x+panelNode.width+48,y:panelNode.position.y},
                        {generationMode:"image",prompt:imagePrompt,composerContent:imagePrompt,count:1,...(ratio ? {size:ratio} : {})});
                    setNodes(previous => [...previous,{...configNode,title:assetName.trim() || "资产参考图"}]);
                    setSelectedNodeIds(new Set([configNode.id]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(configNode.id);
                }}
                onOpenVersions={() => openTextVersions(panelNode.id)}
                onConfirmVersion={draft => confirmDramaVersion(panelNode.id,draft)}
                onBeforeDramaRun={() => awaitCanvasStorePersistence(projectId)}
                onAdoptDramaRun={async (path,shotIds,expectedRevision,episodeReview) => {
                    const adopted=await commitAssistantCanvasGraphWithSaveBarrier(projectId, ({assertCurrent}) => {
                        assertCurrent();
                        return canvasApi<CanvasBackendProject>(path,"POST",{shotIds,expectedRevision,...episodeReview});
                    }, {textVersionNodeId:panelNode.id});
                    return (adopted.document.nodes as CanvasNodeData[]).find(item=>item.id===panelNode.id)?.metadata?.dramaDraft;
                }}
                onContinueEpisode={async episodeId=>{
                    const boardIds=new Set(connections.filter(edge=>edge.fromNodeId===panelNode.id&&
                        nodesRef.current.some(item=>item.id===edge.toNodeId&&item.type==="drama:storyboard")).map(edge=>edge.toNodeId));
                    if(boardIds.size!==1)throw Error("请为此剧集规划连接一个分镜节点。");
                    await openCreativeWorkspace([...boardIds][0],{episodeId});
                }}
                onAdoptVideoPrompts={async(path,command)=>{
                    await commitAssistantCanvasGraphWithSaveBarrier(projectId,({assertCurrent})=>{
                        assertCurrent();
                        return canvasApi<CanvasBackendProject>(path,"POST",command);
                    },{textVersionNodeId:panelNode.id});
                }}
                onMigrateDramaSequences={async(path,command)=>{
                    await commitAssistantCanvasGraphWithSaveBarrier(projectId,({assertCurrent})=>{
                        assertCurrent();
                        return canvasApi<CanvasBackendProject>(path,"POST",command);
                    },{textVersionNodeId:panelNode.id});
                }}
                onAdoptDramaAssetCandidate={async(path,command)=>{
                    const result=await commitAssistantCanvasGraphWithSaveBarrier(projectId,({assertCurrent})=>{
                        assertCurrent();
                        return canvasApi<CanvasBackendProject&{mapping:import("@/features/canvas-assistant/drama-asset-directory-state").AssetAdoptionMapping}>(path,"POST",command);
                    },{textVersionNodeId:panelNode.id});
                    return result as CanvasBackendProject&{mapping:import("@/features/canvas-assistant/drama-asset-directory-state").AssetAdoptionMapping};
                }}
                versionBusy={textVersionBusy}
                onCreateDramaShotGroup={async shotIds=>{
                    const source=nodesRef.current.find(node=>node.id===panelNode.id);
                    const confirmed=readStoryboardDraft(source?.metadata?.dramaConfirmed??"");
                    if(!confirmed)throw Error("请先确认分镜后再组建批量任务");
                    const configs=findDramaVideoConfigs(panelNode.id,nodesRef.current,connectionsRef.current);
                    const ids=resolveDramaShotGroupConfigs(confirmed.shots,shotIds,configs);
                    if(!await createShotGroup(ids))throw Error("未创建镜头组，请检查当前视频配置后重试");
                    message.success(`已组建 ${ids.length} 个镜头，等待批量预检`);
                    if(workspaceMode)setCreativeWorkspaceNodeId(null);
                }}                onChange={patch => handleConfigNodeChange(panelNode.id, patch)} onCreateVideoConfigs={(inputs, batch) => {
                    const source = nodesRef.current.find(item => item.id === panelNode.id);
                    const confirmed = readStoryboardDraft(source?.metadata?.dramaConfirmed ?? "");
                    const {graph,result}=planDramaBatchVideoConfigs(source,confirmed?.shots??[],inputs,nodesRef.current,connectionsRef.current,style,ratio);
                    if (!graph.configIds.length) {if(!batch)throw Error(result.failures[0]?.error??"未创建视频配置");return result;}
                    nodesRef.current = graph.nodes;
                    connectionsRef.current = graph.connections;
                    setNodes(graph.nodes);
                    setConnections(graph.connections);
                    setSelectedNodeIds(new Set(graph.configIds));
                    setSelectedConnectionId(null);
                    setDialogNodeId(batch ? null : graph.configIds[0]);
                    if(workspaceMode&&!batch)setCreativeWorkspaceNodeId(null);
                    return result;
                }} /></Suspense> :
            panelNode.type === CanvasNodeType.Director ? null : panelNode.type === COMFY_WORKFLOW_MOCK_TYPE ? (
                <Suspense fallback={<div className="rounded-xl p-4">正在加载工作流参数…</div>}>
                    <ComfyWorkflowInstancePanel
                        node={panelNode}
                        connections={connections}
                        onExecute={() => executeComfyWorkflow(panelNode.id)}
                        onCancel={()=>cancelComfyWorkflow(panelNode.id)}
                        backendExecution={backendComfyEnabled}
                        projectId={projectId}
                        onExecutionChange={(execution)=>handleConfigNodeChange(panelNode.id,{comfyExecution:execution})}
                        comfyInstanceId={globalComfyInstanceId}
                        onChange={(patch) => handleConfigNodeChange(panelNode.id, patch)}
                        onTemplateChange={(patch, boundWorkflowName) => {
                            const candidate = applyNodeConfigPatch(panelNode, patch);
                            const candidateNodes = nodesRef.current.map((n) => n.id === panelNode.id ? candidate : n);
                            const visibleInputIds = new Set(getCanvasVisiblePorts(candidate)
                                .filter(port=>port.direction==="target").map(port=>port.id));
                            const hiddenWire = connectionsRef.current.find(edge=>edge.toNodeId===panelNode.id && edge.toPortId &&
                                candidate.metadata?.comfyPorts?.some(port=>port.direction==="target" && port.id===edge.toPortId) &&
                                !visibleInputIds.has(edge.toPortId));
                            if (hiddenWire) {
                                message.error("输入端口已有连线，请先断开原连线再隐藏该端口。");
                                return false;
                            }
                            const errors = validateCanvasPortConnections(candidateNodes, connectionsRef.current);
                            if (errors.length) {
                                message.error("Template ports conflict with existing connections: " + errors[0].error);
                                return false;
                            }
                            handleConfigNodeChange(panelNode.id, patch, boundWorkflowName);
                            return true;
                        }}
                        onClose={() => setDialogNodeId(null)}
                    />
                </Suspense>
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    nodeId={panelNode.id}
                    onStartReferenceSelection={startNodeReferenceSelection}
                    onDisconnectReference={(sourceId, targetId) => setConnections((prev) => prev.filter((connection) => connection.fromNodeId !== sourceId || connection.toNodeId !== targetId))}
                    projectId={projectId}
                    value={panelNode.metadata?.generationMode === "text"
                        ? showLegacySkillMentions(panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? "", panelNode.metadata?.skillBinding)
                        : panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    enableSkills={panelNode.metadata?.generationMode === "text"}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, panelNode.metadata?.skillBinding?.mode === "manual"
                        ? { composerContent, skillBinding: { mode: "off", skillIds: [] } }
                        : { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    onBboxEdit={(node)=>void openBboxEditor(node)}
                    onStartReferenceSelection={startNodeReferenceSelection}
                    onDisconnectReference={(sourceId, targetId) => {
                        const configTarget = connectionsRef.current.find((connection) => connection.fromNodeId === targetId && nodesRef.current.some((node) => node.id === connection.toNodeId && node.type === CanvasNodeType.Config));
                        const referenceTarget = configTarget && connectionsRef.current.some((connection) => connection.fromNodeId === sourceId && connection.toNodeId === configTarget.toNodeId) ? configTarget.toNodeId : targetId;
                        setConnections((prev) => prev.filter((connection) => connection.fromNodeId !== sourceId || connection.toNodeId !== referenceTarget));
                    }}
                    nodes={nodes}
                    connections={connections}
                    projectId={projectId}
                    isRunning={runningNodeId === panelNode.id}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onStop={stopConfigGeneration}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            );
        },
        [backendComfyEnabled,cancelComfyWorkflow,startNodeReferenceSelection,connections,nodes,executeComfyWorkflow,globalComfyInstanceId,openBboxEditor,
            handleConfigNodeChange,handleGenerateNode,handleNodePromptChange,message,projectId,runningNodeId,stopConfigGeneration,
            openTextVersions,confirmDramaVersion,textVersionBusy,openCreativeWorkspace,updateProject,generateDramaSketch],
    );

    const handleDirectorExport = useCallback(
        (directorNodeId: string) => async (kind: "image" | "video", blob: Blob) => {
            const director = nodesRef.current.find((node) => node.id === directorNodeId);
            const base = director?.position || getCanvasCenter();
            const offset = { x: base.x + (director?.width || 340) + 32, y: base.y };
            const node = createCanvasNode(kind === "image" ? CanvasNodeType.Image : CanvasNodeType.Video, offset);
            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            try {
                if (kind === "image") {
                    const image = await uploadImage(blob);
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, width: image.width, height: image.height, metadata: { ...item.metadata, ...imageMetadata(image) } } : item)));
                } else {
                    const video = await uploadMediaFile(blob, "director");
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, width: video.width || 420, height: video.height || 236, metadata: { ...item.metadata, ...videoMetadata(video) } } : item)));
                }
            } catch {
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: "error" } } : item)));
            }
        },
        [getCanvasCenter],
    );

    const closeCreativeWorkspace=useCallback(async()=>{
        try{
            await awaitCanvasStorePersistence(projectId);
            creativeWorkspaceRequestRef.current++;
            activeStoryEditorRef.current=null;
            setCreativeWorkspaceNodeId(null);
            setStorySyncEpoch(value=>value+1);
            setTextVersionsNodeId(current=>current===creativeWorkspaceNodeId?null:current);
        }catch(error){message.error(error instanceof Error?error.message:"保存失败，编辑器保持打开");throw error;}
    },[projectId,message,creativeWorkspaceNodeId]);
    const creativeWorkspaceNode=creativeWorkspaceNodeId?
        nodes.find(node=>node.id===creativeWorkspaceNodeId):undefined;

    const openStoryWorkspace=useCallback((nodeId:string)=>void openCreativeWorkspace(nodeId).catch(error=>message.error(String(error))),[openCreativeWorkspace,message]);
    const renderNodeContentPanel = useCallback(
        (contentNode: CanvasNodeData) => (contentNode.type==="drama:assets" || contentNode.type==="drama:episodes" || contentNode.type==="drama:storyboard") ? (
            <DramaNodeSummaryCard node={contentNode} projectId={projectId} onOpen={openCreativeWorkspace}/>
        ) : contentNode.type === "drama:source" ? (
            <DramaSourceNode key={contentNode.id} node={contentNode}
                sourceState={storySourceState(storySourceIndex.get(contentNode.id)??[],contentNode.metadata?.dramaTextSourceSync)}
                onOpenEditor={openStoryWorkspace}/>
        ) : contentNode.metadata?.creativePayloadRef ? (
            <LazyCreativeNode projectId={projectId} nodeId={contentNode.id} stage={contentNode.type}/>
        ) : isInlineDramaNode(contentNode.type) ? renderNodePanel(contentNode) : (
            <CanvasConfigNodePanel
                node={contentNode}
                nodes={inputGraphNodes}
                connections={connections}
                onConfigChange={handleConfigNodeChange}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onStop={stopConfigGeneration}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
        ),
        [stopConfigGeneration, handleConfigNodeChange, handleGenerateNode,inputGraphNodes,connections,renderNodePanel,storySourceIndex,openCreativeWorkspace,openStoryWorkspace],
    );

    // Grouped so NodeLayer's prop list stays readable. The node still receives each entry as its own
    // prop, so an entry that changes identity only re-renders the nodes it actually affects.
    const sharedNodeProps = useMemo<SharedNodeProps>(() => ({ viewportRef, renderPanel: renderNodePanel, renderNodeContent: renderNodeContentPanel }), [renderNodeContentPanel, renderNodePanel]);

    // Rebuilt every render on purpose: CanvasActionsProvider only reads it through a ref, so the
    // identity that reaches consumers stays stable no matter how often these callbacks change.
    const canvasActions: CanvasActions = {
        onMouseDown: handleNodeMouseDown,
        onSelectCapture: handleNodeSelectCapture,
        onHoverStart: handleNodeHoverStart,
        onHoverEnd: handleNodeHoverEnd,
        onConnectStart: handleConnectStart,
        onResizeStart: handleNodeResizeStart,
        onResize: handleNodeResize,
        onImageDimensions: handleGeneratedImageDimensions,
        onVideoDimensions: handleGeneratedVideoDimensions,
        onResizeEnd: handleNodeResizeEnd,
        onContentChange: handleNodeContentChange,
        onTitleChange: handleNodeTitleChange,
        onTitleEditingChange: handleNodeTitleEditingChange,
        onContextMenu: handleNodeContextMenu,
        onToggleBatch: toggleBatchExpanded,
        onSetBatchPrimary: setBatchPrimary,
        onDuplicateBatchImage: duplicateBatchImage,
        onRetryBatchImage: retryBatchImage,
        onDeleteBatchImage: deleteBatchImage,
        onRetry: handleNodeRetry,
        onGenerateImage: generateImageFromTextNode,
        onOpenTextVersions: openTextVersions,
        onViewImage: handleNodeViewImage,
    };

    if (!projectLoaded) return projectLoadError||backendSaveError ? <div className="flex h-full items-center justify-center gap-3 p-8">本地后端不可用：{projectLoadError||backendSaveError}<Button onClick={()=>{void loadProjects().then(()=>setProjectLoadAttempt(n=>n+1)).catch(error=>setProjectLoadError(String(error)))}}>重试</Button></div> : <CanvasRefreshShell />;

    return (
        <main className="flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            <CanvasPerfBridge containerRef={containerRef} viewport={viewport} setViewport={setViewport} setNodes={setNodes} selectedNodeIds={selectedNodeIds} nodes={nodes} connections={connections} />
            <CanvasSidePanel nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focusNode} onPreviewNode={setPreviewNodeId} onInsertAsset={handleAssetInsert} />
            <section className="relative min-w-0 flex-1 overflow-hidden">
                {backendSaveError?<div role="alert" className="absolute right-4 top-16 z-[100] max-w-lg rounded-lg border border-red-500 bg-background p-3 text-sm shadow-lg">
                    {backendSaveError.startsWith("project_revision_conflict")?<>
                        <div className="font-medium">画布版本冲突：服务端图已发生变化，已保留本地未保存草稿。</div>
                        <div className="mt-1 text-xs opacity-75">为保护 Task 创建的节点和连线，旧快照不会覆盖服务端。可先导出本地草稿，再明确选择舍弃它并重新载入。</div>
                        <div className="mt-2 flex flex-wrap gap-2">
                            <Button size="small" onClick={()=>{
                                const backup={projectId,title:currentProjectTitle,nodes,connections,exportedAt:new Date().toISOString(),reason:"canvas_revision_conflict"};
                                saveAs(new Blob([JSON.stringify(backup,null,2)],{type:"application/json"}),projectId+"-unsaved-canvas-draft.json");
                            }}>导出本地草稿</Button>
                            <Button size="small" onClick={()=>{
                                if(window.confirm("重新载入服务端画布会舍弃本地所有未保存编辑。建议先导出草稿。确定舍弃并刷新吗？"))
                                    window.location.reload();
                            }}>舍弃草稿并重新载入</Button>
                        </div>
                    </>:<>
                        画布自动保存失败：{backendSaveError}
                        <Button size="small" className="ml-2" onClick={()=>{void awaitCanvasStorePersistence().catch(error=>message.error(String(error)))}}>重试保存</Button>
                    </>}
                </div>:null}
                <CanvasTopBar
                    title={currentProjectTitle || t("canvas.projectPage.untitledCanvas")}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    onHome={()=>{void awaitCanvasStorePersistence(projectId).then(()=>navigate("/")).catch(error=>message.error("未保存，无法离开："+String(error)))}}
                    onProjects={()=>{void awaitCanvasStorePersistence(projectId).then(()=>navigate("/canvas")).catch(error=>message.error("未保存，无法离开："+String(error)))}}
                    onCreateProject={createAndOpenProject}
                    onDeleteProject={deleteCurrentProject}
                    onExportProject={exportCurrentProject}
                    onImportImage={() => handleUploadRequest()}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onOpenJobHistory={()=>setJobHistoryOpen(true)}
                    onOpenAssistant={()=>setAssistantOpen(value=>!value)}
                />

                {assistantEverOpened ? <Suspense fallback={null}>
                <CanvasAssistantPanel key={projectId} projectId={projectId} comfyInstanceId={globalComfyInstanceId}
                    projectTitle={currentProjectTitle||"未命名画布"} open={assistantOpen}
                    onClose={()=>setAssistantOpen(false)} sessions={chatSessions} setSessions={setChatSessions}
                    activeChatId={activeChatId} setActiveChatId={setActiveChatId}
                    selectedNodes={assistantSelectedNodes} getContext={getAssistantContext} getResourceReferences={getAssistantResourceReferences}
                    openDramaImpactTarget={async(sourceId,kind,id)=>{
                        if(kind==="config"){
                            const target=nodesRef.current.find(item=>item.id===id&&item.metadata?.dramaVideoSource);
                            if(!target)throw Error("对应视频配置已不存在。");
                            setSelectedNodeIds(new Set([id]));setSelectedConnectionId(null);setDialogNodeId(id);
                            return;
                        }
                        const ids=nodesRef.current.filter(item=>item.type===(kind==="episode"?"drama:episodes":"drama:storyboard")).map(item=>item.id);
                        await ensureCreativeNodesLoaded(projectId,ids);
                        const live=useCanvasStore.getState().openProject(projectId)?.nodes??[];
                        const targets=live.filter(item=>ids.includes(item.id)&&(kind==="episode"?
                            readEpisodeDraft(item.metadata?.dramaConfirmed??"")?.episodes.some(episode=>episode.id===id):
                            readStoryboardDraft(item.metadata?.dramaConfirmed??"")?.shots.some(shot=>shot.id===id)));
                        const chosen=targets.find(item=>item.id===sourceId)??(targets.length===1?targets[0]:undefined);
                        if(!chosen)throw Error("无法唯一定位已确认的创作条目，请人工核对。");
                        await openCreativeWorkspace(chosen.id,kind==="episode"?{episodeId:id}:{shotId:id});
                    }}
                    preflightDramaImpact={async id=>{
                        const source=nodesRef.current.find(item=>item.id===id)?.metadata?.dramaVideoSource;
                        if(!source)throw Error("对应视频配置缺少分镜来源。");
                        const upstream=connectionsRef.current.filter(edge=>edge.toNodeId===source.nodeId)
                            .map(edge=>nodesRef.current.find(item=>item.id===edge.fromNodeId))
                            .filter(item=>item?.type==="drama:assets");
                        if(upstream.length!==1||!upstream[0])throw Error("请在分镜工作台核对关联的资产规划。");
                        const assetId=upstream[0].id;
                        await ensureCreativeNodesLoaded(projectId,[source.nodeId,assetId]);
                        const live=useCanvasStore.getState().openProject(projectId)?.nodes??[];
                        const board=live.find(item=>item.id===source.nodeId);
                        const assetNode=live.find(item=>item.id===assetId);
                        const shots=readStoryboardDraft(board?.metadata?.dramaConfirmed??"")?.shots??[];
                        const shot=shots.find(item=>item.id===source.shot);
                        const assets=readAssetDraft(assetNode?.metadata?.dramaConfirmed??"")?.assets;
                        if(!shot||!assets||!board?.metadata?.dramaConfirmedVersionId)throw Error("请先确认分镜和资产版本。");
                        const snapshot={version:1 as const,stage:"storyboard" as const,revision:1,inputRevisions:{},assets,shots,
                            references:assetNode?.metadata?.dramaAssetReferences??[]};
                        const input=buildDramaVideoInput(snapshot,shot);
                        const setting=board.metadata.dramaShotProduction?.[shot.id];
                        const result=await auditDramaProduction(setting?applyDramaProduction(input,setting):input,effectiveConfig,{
                            setting,visualStyle:source.visualStyle,sourceRevisionId:board.metadata.dramaConfirmedVersionId,
                            missingReferenceIds:dramaVideoMissingReferenceIds(snapshot,shot)
                        });
                        return result.ready?"来源镜头预检通过":result.error??"来源镜头预检未通过，请打开配置核对。";
                    }}
                    getWorkflowTemplates={getAssistantWorkflowTemplates} getCanvasCenter={getCanvasCenter}
                    assertCanvasCurrent={()=>{if(activeProjectIdRef.current!==projectId)throw Error("画布项目已切换，请重新生成 Task 预览");}}
                    persistCanvasContext={()=>awaitCanvasStorePersistence(projectId)}
                    onApplyActions={applyAssistantGraphActions} freezeCanvasEdit={freezeAssistantEdit} prepareCanvasEdit={prepareAssistantGraphBatch} onRunActions={executeAssistantNodeActions} config={effectiveConfig}/>                </Suspense> : null}

                <CanvasJobHistory projectId={projectId} open={jobHistoryOpen}
                    onClose={()=>setJobHistoryOpen(false)}
                    onObserveJob={jobId=>monitorSqliteJobRef.current(jobId)}
                    onRefreshCanvas={async()=>{
                        const result=await refreshSqliteComfyArtifacts({
                            projectId,
                            getLocalGraph:()=>({nodes:nodesRef.current,connections:connectionsRef.current}),
                            applyGraph:graph=>{
                                if(activeProjectIdRef.current!==projectId||!pageMountedRef.current)return;
                                nodesRef.current=graph.nodes;connectionsRef.current=graph.connections;
                                setNodes(graph.nodes);setConnections(graph.connections);
                            }
                        });
                        return result!=="conflict";
                    }}
                />

                <AtelierCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onViewportChange={handleViewportChange}
                    onViewportFrameChange={handleViewportFrameChange}
                    onWheelActivityChange={setIsWheelZooming}
                    onWheelRenderPressureChange={setWheelRenderPressure}
                    onWheelZoomDirectionChange={setWheelZoomDirection}
                    onPanActivityChange={setIsCanvasPanning}
                    onCanvasMouseDown={referencePickerNodeId ? () => {} : handleCanvasMouseDown}
                    onCanvasDeselect={referencePickerNodeId ? () => {} : deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referencePickerNodeId) return;
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    <ConnectionLayer
                        connections={visibleConnections}
                        wheelZoomActive={isWheelZooming}
                        panActive={isCanvasPanning}
                        containerRef={containerRef}
                        viewportRef={viewportRef}
                        viewport={viewport}
                        viewportSize={size}
                        devicePixelRatio={devicePixelRatio}
                        movingNodeIds={edgeMotionNodeIds}
                        nodeById={nodeById}
                        selectedConnectionId={selectedConnectionId}
                        relatedConnectionIds={relatedHighlight.connectionIds}
                        onSelect={handleConnectionSelect}
                        onContextMenu={handleConnectionContextMenu}
                        onDelete={deleteConnection}
                    />

                    <ActiveConnectionOverlay connectingParams={connectingParams} mouseWorld={mouseWorld} connectionTargetNodeId={connectionTargetNodeId} nodeById={nodeById} />

                    {/* Panels rendered inside a node's DOM read the graph through this context,
                        instead of the controller precomputing references and generation inputs for
                        every node on every change. */}
                    <CanvasActionsProvider actions={canvasActions}>
                        <CanvasGraphIndexProvider index={inputGraphIndex}>
                            <NodeLayer
                                nodes={visibleNodes}
                                canonicalNodes={nodes}
                                wheelZoomDirection={wheelZoomDirection}
                                wheelRenderPressure={wheelRenderPressure}
                                wheelZoomActive={isWheelZooming}
                                scale={viewport.k}
                                viewportWidth={size.width}
                                viewportHeight={size.height}
                                devicePixelRatio={devicePixelRatio}
                                // Only promotion ordering needs the center. Freeze it while
                                // gestures pause promotion so ordinary pans cannot invalidate
                                // every memoized NodeLayer child.
                                centerX={isCanvasPanning || isNodeDragging || isNodeResizing || Boolean(selectionBox) || isWheelZooming || Boolean(connectingParams) ? 0 : (size.width / 2 - viewport.x) / viewport.k}
                                centerY={isCanvasPanning || isNodeDragging || isNodeResizing || Boolean(selectionBox) || isWheelZooming || Boolean(connectingParams) ? 0 : (size.height / 2 - viewport.y) / viewport.k}
                                pausePromotions={isCanvasPanning || isNodeDragging || isNodeResizing || Boolean(selectionBox) || isWheelZooming || Boolean(connectingParams)}
                                shared={sharedNodeProps}
                                selectedNodeIds={selectedNodeIds}
                                relatedNodeIds={relatedHighlight.nodeIds}
                                activeNodeId={activeNodeId}
                                connectionTargetNodeId={connectionTargetNodeId}
                                isConnecting={Boolean(connectingParams)}
                                panelNodeId={dialogNodeId}
                                isNodeResizing={isNodeResizing}
                                isMarqueeActive={Boolean(selectionBox)}
                                dropTargetGroupId={dropTargetGroupId}
                                expandedImageNodeIds={expandedImageNodeIds}
                                showImageInfo={showImageInfo}
                                groupChildCountById={groupChildCountById}
                            />
                        </CanvasGraphIndexProvider>
                    </CanvasActionsProvider>

                    {referencePickerNodeId ? visibleNodes.map((node) => {
                        const pickImage = referencePicker?.onImagePick;
                        const storageKey = pickImage && node.type === CanvasNodeType.Image ? resolveCanvasImage(node)?.storageKey : undefined;
                        const available = node.id !== referencePickerNodeId && (pickImage
                            ? Boolean(storageKey && isCanvasCasKey(storageKey))
                            : isResourceNode(node) && !referenceConnectedNodeIds.has(node.id));
                        const label = node.id === referencePickerNodeId ? "正在添加参考" : !pickImage && referenceConnectedNodeIds.has(node.id) ? "已添加" : available ? "选取为参考" : "不可选取";
                        return <button key={`reference-picker:${node.id}`} type="button" aria-label={`${label}：${node.title || node.id}`} aria-disabled={!available}
                            className={`absolute z-[80] grid place-items-center rounded-3xl border-2 ${available ? "cursor-pointer hover:border-current" : "cursor-not-allowed"}`}
                            style={{ transform: `translate(${node.position.x}px, ${node.position.y}px)`, width: node.width, height: node.height, borderColor: available ? theme.node.muted : "transparent", background: `color-mix(in srgb, ${theme.canvas.background} ${available ? 20 : 65}%, transparent)`, color: theme.node.text }}
                            onPointerDown={(event) => { if (event.button === 0) event.stopPropagation(); }}
                            onMouseDown={(event) => { if (event.button === 0) event.stopPropagation(); }}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onClick={(event) => {
                                event.stopPropagation();
                                if (!available) return;
                                if (pickImage && storageKey) {
                                    pickImage(storageKey);
                                    exitNodeReferenceSelection();
                                } else {
                                    connectNodes({ nodeId: node.id, handleType: "source" }, { nodeId: referencePickerNodeId, handleType: "target" });
                                }
                            }}>
                            <span className="rounded-lg px-3 py-2 text-sm font-medium" style={{ background: theme.toolbar.panel }}>{label}</span>
                        </button>;
                    }) : null}
                    <SelectionOverlay selectionBox={selectionBox} scale={viewport.k} />
                    {pendingConnectionCreate && connectionCreateMenu ? <ConnectionCreateMenu pending={pendingConnectionCreate} {...connectionCreateMenu} canvasRef={containerRef} viewport={viewport} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            canvasRef={containerRef}
                            viewport={viewport}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </AtelierCanvas>
                {referencePickerNodeId ? <button type="button" className="absolute left-1/2 top-4 z-[90] -translate-x-1/2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }} onClick={exitNodeReferenceSelection}>{referencePicker?.onImagePick ? "点击画布图片添加参考图 · 取消（Esc）" : "点击画布节点添加参考 · 完成选取（Esc）"}</button> : null}

                {directorPanelNode ? <DirectorPanel nodeId={directorPanelNode.id} open onClose={() => setDialogNodeId(null)} onExport={handleDirectorExport(directorPanelNode.id)} /> : null}

                <CanvasNodeHoverToolbar
                    node={toolbarNodeDuringTitleEditing(isNodeDragging || isNodeResizing || nodeImageSettingsOpen || expandedImageNodeIds.has(toolbarNode?.id || "") ? null : toolbarNode, editingNodeTitleId)}
                    viewport={viewport}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onExecuteComfy={(node) => void executeComfyWorkflow(node.id).catch((cause) => message.error("工作流执行失败："+(cause instanceof Error?cause.message:String(cause))))}
                    onCancelComfy={(node) => void cancelComfyWorkflow(node.id)}
                    comfyExecuteDisabled={!projectLoaded || !globalComfyInstanceId || (toolbarNode?.id?comfyExecuteLocksRef.current.has(projectId+":"+toolbarNode.id):false)}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onMaskEdit={(node) => {const image=resolveCanvasImage(node);if(!image?.storageKey||!isCanvasCasKey(image.storageKey)){message.warning("请先保存原图，再编辑蒙版");return;}maskEditSourceRef.current={nodeId:node.id,imageId:image.id,storageKey:image.storageKey,content:image.content};setMaskEditNodeId(node.id)}}
                    onBboxEdit={(node) => void openBboxEditor(node)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onCaptureVideoFrame={(node) => { videoFrameIdentityRef.current = `${projectId}:${node.id}:${node.metadata?.storageKey || ""}:${node.metadata?.content || ""}`; setVideoFrameNodeId(node.id); }}
                    onExtractAudio={node => { void audioExtraction.start(node); }}
                    onCancelExtractAudio={node => audioExtraction.cancel(node.id)}
                    extractingAudio={Boolean(toolbarNode && extractingAudioIds.has(toolbarNode.id))}
                    onTrimAudio={(node) => { audioTrimIdentityRef.current = `${projectId}:${node.id}:${node.metadata?.storageKey || ""}:${node.metadata?.content || ""}`; document.querySelectorAll<HTMLElement>("[data-node-id]").forEach((element) => { if (element.dataset.nodeId === node.id) element.querySelector("audio")?.pause(); }); setAudioTrimNodeId(node.id); }}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={handleNodeViewImage}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                    onOpenTextVersions={openTextVersions}
                />

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canGroupSelected={canGroupSelectedNodes}
                    canvasTool={canvasTool}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onAddGroup={() => createNode(CanvasNodeType.Group)}
                    onGroupSelected={groupSelectedNodes}
                    onShotGroup={canGroupSelectedNodes&&nodes.filter(node=>selectedNodeIds.has(node.id)&&isShotNode(node)).length>=2?
                        ()=>void createShotGroup().catch(error=>message.error(String(error))):undefined}
                    onShotCheck={singleSelectedNodeId&&nodes.some(node=>node.id===singleSelectedNodeId&&node.metadata?.shotGroup)?
                        ()=>openShotPanel({groupId:singleSelectedNodeId,shots:[]}):hasMultipleSelectedNodes&&nodes.some(node=>selectedNodeIds.has(node.id)&&isShotNode(node))?
                        ()=>openShotPanel({shots:selectedShots()}):undefined}
                    onAddDirector={() => createNode(CanvasNodeType.Director)}
                    onAddDramaPipeline={() => {
                        const center = getCanvasCenter();
                        const stageIds = ["source", "assets", "episodes", "storyboard"] as const;
                        const positions = [{x:center.x-780,y:center.y-160},{x:center.x-380,y:center.y-275},{x:center.x-380,y:center.y+180},{x:center.x+20,y:center.y}];
                        const created = stageIds.map((stage,index) => createCanvasNode(`drama:${stage}`, positions[index], {dramaStage:stage,dramaDraft:"",dramaConfirmed:""}));
                        const ids = Object.fromEntries(stageIds.map((stage,index)=>[stage,created[index].id]));
                        const edges = [["source","assets"],["source","episodes"],["assets","storyboard"],["episodes","storyboard"]] as const;
                        setNodes(previous => [...previous,...created]);
                        setConnections(previous => [...previous,...edges.map(([from,to])=>({id:nanoid(),fromNodeId:ids[from],toNodeId:ids[to]}))]);
                        setSelectedNodeIds(new Set(created.map(node=>node.id)));
                    }}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                />

                {isMiniMapOpen ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={handleViewportChange} /> : null}

                {shotPanel&&<CanvasShotPanel title={activeShotGroup?.title??"批量生成检查"} theme={theme} shots={panelShots} nodes={nodes}
                    editable={Boolean(activeShotGroup)} busy={shotBusy} checks={shotChecks} items={shotBatch?.items??[]}
                    excluded={excludedShots} onToggle={(shotId,enabled)=>{
                        setExcludedShots(current=>{const next=new Set(current);if(enabled)next.delete(shotId);else next.add(shotId);return next;});
                        checkedShots.current.clear();setShotChecks([]);
                    }}
                    onClose={()=>setShotPanel(null)} onEdit={editShotGroup} onCheck={inspectShotBatch} onConfirm={confirmShotBatch}
                    onStop={()=>changeShotBatch("stop")} onSelectOutput={(shotId,artifactId)=>changeShotBatch("choose",shotId,artifactId)}
                    onResume={()=>changeShotBatch("resume")}/>}

                <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onFitView={fitViewport} canFocusSelected={nodes.some((node) => selectedNodeIds.has(node.id))} onFocusSelected={focusSelectedNodes} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} />

                {compareImages ? <CanvasImageCompareDialog images={compareImages} onClose={() => setCompareImages(null)} /> : null}
                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        onAskAssistant={contextMenu.type==="node"?()=>{
                            const selected=selectedNodeIdsRef.current;
                            setSelectedNodeIds(new Set(selected.has(contextMenu.nodeId)?selected:[contextMenu.nodeId]));
                            setAssistantOpen(true);setContextMenu(null);
                        }:undefined}
                        onCompareImages={contextMenu.type === "node" && selectedNodeIds.has(contextMenu.nodeId) && selectedNodeIds.size === 2 && nodes.filter((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Image && node.metadata?.content).length === 2 ? () => {
                            const images = nodesRef.current.filter((node) => selectedNodeIdsRef.current.has(node.id) && node.type === CanvasNodeType.Image && node.metadata?.content).map((node) => ({ src: node.metadata!.content!, title: node.title }));
                            if (images.length === 2) setCompareImages([images[0], images[1]]);
                            setContextMenu(null);
                        } : undefined}
                        onSyncPlay={contextMenu.type === "node" && selectedNodeIds.has(contextMenu.nodeId) && nodes.filter((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Video).length > 1 ? () => {
                            const ids = nodesRef.current.filter((node) => selectedNodeIdsRef.current.has(node.id) && node.type === CanvasNodeType.Video && node.metadata?.content).map((node) => node.id);
                            void playCanvasVideosFromStart(ids);
                            setContextMenu(null);
                        } : undefined}
                        onClose={() => setContextMenu(null)}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                const selected = selectedNodeIdsRef.current;
                                deleteNodes(selected.has(contextMenu.nodeId) ? new Set(selected) : new Set([contextMenu.nodeId]));
                            } else if (contextMenu.type === "connection") {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                {creativeWorkspaceNode&&<Suspense fallback={<p role="status">正在加载创作工作区…</p>}>
                    <DramaCreativeWorkspace key={projectId+":"+creativeWorkspaceNode.id}
                        projectId={projectId} nodeId={creativeWorkspaceNode.id}
                        kind={creativeWorkspaceNode.type==="drama:source"?"source":creativeWorkspaceNode.type==="drama:assets"?"assets":creativeWorkspaceNode.type==="drama:episodes"?"episodes":"storyboard"}
                        focus={creativeWorkspaceFocus}
                        candidateCount={creativeWorkspaceNode.metadata?.dramaAssetCandidate?.assets.length??0}
                        versionConfirmed={creativeWorkspaceNode.type==="drama:source"?storyVersionConfirmed(creativeWorkspaceNode):Boolean(creativeWorkspaceNode.metadata?.dramaConfirmed &&
                            (creativeWorkspaceNode.metadata.dramaDraft || creativeWorkspaceNode.metadata.dramaConfirmed || creativeWorkspaceNode.metadata.content || "") === creativeWorkspaceNode.metadata.dramaConfirmed)}
                        versionDraftLabel={creativeWorkspaceNode.type==="drama:source"?storyDraftStatusLabel(creativeWorkspaceNode):undefined}
                        storyVersionAction={creativeWorkspaceNode.type==="drama:source"?{
                            hasText:!!resolveStoryDraft(creativeWorkspaceNode).trim(),busy:textVersionBusy,
                            allowReconfirm:!creativeWorkspaceNode.metadata?.dramaConfirmedVisual||!creativeWorkspaceNode.metadata?.dramaConfirmedVersionId,
                            confirm:async()=>{
                                const current=nodesRef.current.find(node=>node.id===creativeWorkspaceNode.id);
                                if(!current||!resolveStoryDraft(current).trim())throw Error("请输入非空故事正文后再确认版本");
                                if(!storyVersionConfirmed(current)||!current.metadata?.dramaConfirmedVisual||!current.metadata?.dramaConfirmedVersionId)
                                    await confirmDramaVersion(current.id,resolveStoryDraft(current));
                            }
                        }:undefined}
                        color={{fill:theme.node.fill,text:theme.node.text,muted:theme.node.muted}}
                        onClose={closeCreativeWorkspace}
                        onTabChange={tab=>{
                            if(tab==="history")openTextVersions(creativeWorkspaceNode.id);
                            else setTextVersionsNodeId(current=>current===creativeWorkspaceNode.id?null:current);
                        }}
                        renderPanel={(tab,onPendingChange)=>creativeWorkspaceNode.type==="drama:source"?
                            tab==="editor"?<DramaStoryEditor node={creativeWorkspaceNode} projectId={projectId}
                                upstreamSources={storySourceIndex.get(creativeWorkspaceNode.id)??[]}
                                onChange={patch=>persistStoryPatch(creativeWorkspaceNode.id,patch)}
                                versionBusy={textVersionBusy} onPendingChange={onPendingChange}/>:
                            <DramaStoryHistorySummary node={creativeWorkspaceNode}
                                sources={storySourceIndex.get(creativeWorkspaceNode.id)??[]}
                                nodes={inputGraphNodes} connections={connections} versionBusy={textVersionBusy}
                                onChange={patch=>persistStoryPatch(creativeWorkspaceNode.id,patch)}
                                onSnapshotDraft={()=>backupStoryDraftBeforeReplace(creativeWorkspaceNode.id)}
                                getCurrent={()=>{
                                    if(activeProjectIdRef.current!==projectId)return null;
                                    const current=nodesRef.current.find(node=>node.id===creativeWorkspaceNode.id);
                                    if(current?.type!=="drama:source")return null;
                                    return {node:current,sources:storyTextSources(current.id,nodesRef.current,connectionsRef.current)};
                                }}/>:
                            renderNodePanel(creativeWorkspaceNode,true,tab as DramaWorkspaceTab,creativeWorkspaceFocus,onPendingChange)}
                        renderHistoryPanel={(historyLocked)=>textVersionsNode?.id===creativeWorkspaceNode.id?
                            <CanvasTextVersionsModal inline key={`${projectId}:${creativeWorkspaceNode.id}:inline`}
                                open versions={textVersions} listLoading={versionsLoading} listError={versionsLoadError}
                                loadVersion={loadTextVersion} currentContent={versionNodeContent(textVersionsNode)}
                                storyboard={textVersionsNode.type==="drama:storyboard"}
                                story={textVersionsNode.type==="drama:source"}
                                confirmedContent={textVersionsNode.metadata?.dramaConfirmed??""}
                                onClose={()=>setTextVersionsNodeId(null)}
                                onSave={note=>saveTextVersion(textVersionsNode.id,note)}
                                onDelete={versionId=>void deleteTextVersion(textVersionsNode.id,versionId)}
                                onRestore={version=>restoreTextVersion(textVersionsNode.id,version)}
                                retryPending={false} busy={textVersionBusy||historyLocked}
                                onRetryPersistence={async()=>{refreshVersions(value=>value+1);}}/>:
                            <p role="status" className="p-4 text-xs" style={{color:theme.node.muted}}>正在加载历史版本…</p>}/>
                </Suspense>}

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />

                {textVersionsNode&&textVersionsNode.id!==creativeWorkspaceNode?.id?<CanvasTextVersionsModal key={`${projectId}:${textVersionsNode.id}`} open versions={textVersions} listLoading={versionsLoading} listError={versionsLoadError} loadVersion={loadTextVersion} currentContent={versionNodeContent(textVersionsNode)}
                    story={textVersionsNode.type==="drama:source"}
                    storyboard={textVersionsNode.type==="drama:storyboard"}
                    confirmedContent={isDramaVersionNode(textVersionsNode)?textVersionsNode.metadata?.dramaConfirmed??"":undefined}
                    onClose={()=>setTextVersionsNodeId(null)} onSave={note=>saveTextVersion(textVersionsNode.id,note)}
                    onDelete={versionId=>void deleteTextVersion(textVersionsNode.id,versionId)} onRestore={version=>restoreTextVersion(textVersionsNode.id,version)}
                    retryPending={false} busy={textVersionBusy}
                    onRetryPersistence={async () => { refreshVersions(value => value + 1); }} />:null}

                {videoFrameNode ? <CanvasVideoFrameDialog key={`${projectId}:${videoFrameNode.id}:${videoFrameNode.metadata?.storageKey || ""}:${videoFrameNode.metadata?.content || ""}`} node={videoFrameNode} open onClose={() => setVideoFrameNodeId(null)} onCapture={(blob, timeMs) => captureVideoFrame(videoFrameNode, blob, timeMs)} /> : null}

                {audioTrimNode ? <CanvasAudioTrimDialog key={`${projectId}:${audioTrimNode.id}:${audioTrimNode.metadata?.storageKey || ""}:${audioTrimNode.metadata?.content || ""}`} node={audioTrimNode} open onClose={() => setAudioTrimNodeId(null)} onTrim={(blob, startMs, endMs, durationMs, signal) => trimAudioNode(audioTrimNode, blob, startMs, endMs, durationMs, signal)} /> : null}

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => void cropImageNode(cropNode!, crop)} /> : null}

                {maskEditNode&&maskEditSourceRef.current?.nodeId===maskEditNode.id ? (
                    <CanvasNodeMaskEditDialog dataUrl={maskEditSourceRef.current.content||canvasCasUrl(maskEditSourceRef.current.storageKey)||""} open={Boolean(maskEditNode)} onClose={() => setMaskEditNodeId(null)} onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)} onSaveMask={(data)=>void saveImageNodeMask(maskEditNode,data).catch(error=>message.error(error instanceof Error?error.message:String(error)))} onClearMask={()=>clearImageNodeMask(maskEditNode)} hasSavedMask={Boolean(editedMask)} initialMaskDataUrl={(()=>{const key=editedMask?.mask.storageKey;return key?canvasCasUrl(key)??undefined:undefined})()}/>
                ) : null}

                {bboxLayoutNode ? <CanvasNodeBBoxLayoutDialog key={projectId+":"+bboxLayoutNode.id} open targetId={bboxLayoutNode.id} initialImage={bboxSourceImage} initialDimensions={bboxInitialDimensions} initialLayout={bboxLayoutNode.metadata?.bboxLayout} initialPrompt={bboxLayoutNode.metadata?.composerContent ?? bboxLayoutNode.metadata?.prompt} initialSize={bboxSizeForNode(bboxLayoutNode,buildGenerationConfig(effectiveConfig, bboxLayoutNode, "image").size)} onClose={() => {bboxOpenRequest.current++;setBboxLayoutNodeId(null)}} onAnalyze={(image,signal)=>analyzeImageForBbox(effectiveConfig,projectId,image,signal)} onApply={(layout, promptJson, width, height, replacePrompt) => applyBboxLayout(bboxLayoutNode.id, layout, promptJson, width, height, replacePrompt)} /> : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => void splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} />
                ) : null}

                <Modal title={t("canvas.projectPage.superResolve")} open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">{t("canvas.projectPage.notImplemented")}</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                <Modal
                    title={t("canvas.projectPage.imageDetails")}
                    open={Boolean(previewContent)}
                    centered
                    onCancel={() => setPreviewNodeId(null)}
                    footer={null}
                    width="auto"
                    styles={{ body: { padding: 0, display: "flex", justifyContent: "center", alignItems: "center", maxHeight: "80vh" } }}
                >
                    {previewContent ? <img src={previewContent} alt={previewNode?.title || t("assets.kinds.image")} style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} /> : null}
                </Modal>

                <Modal
                    title={t("canvas.projectPage.clearTitle")}
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>{t("common.cancel")}</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                {t("canvas.projectPage.clear")}
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">{t("canvas.projectPage.clearDescription")}</p>
                </Modal>

                <AssetPickerModal open={assetPickerOpen} onInsert={handleAssetInsert} onClose={() => setAssetPickerOpen(false)} />
            </section>
        </main>
    );
}

function findVideoFramePosition(source: CanvasNodeData, size: { width: number; height: number }, nodes: CanvasNodeData[]): Position {
    const gap = 24;
    const x = source.position.x + source.width + 96;
    let y = source.position.y;
    for (let attempt = 0; attempt < nodes.length + 1; attempt += 1) {
        const collisions = nodes.filter((node) => node.type !== CanvasNodeType.Group && x < node.position.x + node.width + gap && x + size.width + gap > node.position.x && y < node.position.y + node.height + gap && y + size.height + gap > node.position.y);
        if (!collisions.length) return { x, y };
        y = Math.max(...collisions.map((node) => node.position.y + node.height + gap));
    }
    return { x, y };
}
