export type Position = {
    x: number;
    y: number;
};

export type ViewportTransform = {
    x: number;
    y: number;
    k: number;
};

export enum CanvasNodeType {
    Image = "image",
    Text = "text",
    Config = "config",
    Video = "video",
    Audio = "audio",
    Group = "group",
    Director = "director",
}

// Node types are open strings: built-ins use CanvasNodeType and plugins use "<pluginId>:<name>".
export type CanvasNodeTypeId = CanvasNodeType | (string & {});

/** Only explicit port-aware edges use these descriptors. Existing edges keep legacy semantics. */
export type CanvasPortValueKind = "STRING" | "INT" | "FLOAT" | "BOOLEAN" | "IMAGE" | "MASK" | "LATENT" | "CONDITIONING" | "VIDEO" | "AUDIO" | "JSON";
export type CanvasPortDescriptor = {
    id: string;
    label: string;
    direction: "source" | "target";
    valueKind: CanvasPortValueKind;
    required?: boolean;
    /** Optional workflow input: hide its canvas socket, not its template binding. */
    canvasVisible?: boolean;
};

export type CanvasNodeStatus = "idle" | "success" | "loading" | "error";
export type CanvasGenerationMode = "text" | "image" | "video" | "audio";
export type CanvasImageGenerationType = "generation" | "edit";
export type CanvasShot = {
    shotId: string;
    generationNodeId: string;
    mode: "independent" | "continuity";
    take?: { storageKey: string; artifactId?: string; jobId?: string };
};

export type CanvasVideoReference = { id: string; kind: "image" | "video" | "audio"; role?: "first_frame" | "last_frame" | "reference_image" | "reference_video" | "reference_audio"; storageKey?: string; url?: string; dataUrl?: string; mimeType?: string; durationMs?: number; bytes?: number; width?: number; height?: number };
export type CanvasVideoTask = { provider: "volcengine_ark" | "router_local" | "openai" | "plugin"; channelId?: string; model: string; taskId: string; startedAt: number; status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "expired" };

export type CanvasNodeImage = {
    modelArtifact?: CanvasNodeMetadata["modelArtifact"];
    id: string;
    status: CanvasNodeStatus;
    errorDetails?: string;
    content: string;
    storageKey: string;
    naturalWidth: number;
    naturalHeight: number;
    bytes: number;
    mimeType: string;
    mask?: CanvasImageMask;
};

/** Immutable PNG mask bound to the exact source image version it was drawn on. */
export type CanvasImageMask = { storageKey:string; width:number; height:number; bytes:number; sourceStorageKey:string; sourceImageId?:string };

export type CanvasNodeMetadata = {
    dramaSketch?: import("./backend-contracts").DramaSketchSource & {submittedAt:number;submissionOrder:number};
    dramaSketchPrompts?: Record<string,Partial<Record<import("./backend-contracts").DramaSketchFormat,string>>>;
    dramaSketchFormats?: Record<string,import("./backend-contracts").DramaSketchFormat>;
    dramaDraft?: string;
    /** Last explicitly imported text source. Confirmed stories are never changed by source sync. */
    dramaTextSourceSync?: {nodeId:string;edgeId:string;digest:string;baselineDigest:string};
    dramaConfirmed?: string;
    dramaConfirmedVersionId?: string;
    dramaAssetReferenceRevisionId?: string;
    dramaAssetReferenceEntries?: {id:string;digest:string}[];
    creativePayloadRef?: {nodeId:string;schemaVersion:1};
    /** Read-only projection for an unloaded story; never a draft body. */
    dramaStorySummary?: {preview:string;length:number;hasText:boolean;confirmedTextMatches:boolean;hadConfirmed:boolean;hasStoredText:boolean};
    dramaShotProduction?: Record<string,import("@/features/canvas-assistant/drama-pipeline-media").DramaShotProduction>;
    dramaAssetCandidate?: {id:string;baseline:string;assets:import("@/features/canvas-assistant/canvas-drama-pipeline").DramaAsset[]};
    dramaSourceParagraphs?: {id:string;text:string;line:number;status:string;replaces?:string[]}[];
    dramaInputDependencies?: {nodeId:string;edgeId:string;revisionId:string|null;mediaRevisionId?:string|null;mediaEntries?:{id:string;digest:string}[];visualDigest?:string;digest:string;entries:{id:string;digest:string}[]}[];
    dramaFilmStyle?: string;
    dramaArtDirection?: {palette:string;lighting:string;characterDesign:string;anchors:string};
    dramaConfirmedVisual?: {artDirection:Partial<Record<"palette"|"lighting"|"characterDesign"|"anchors",string>>;visualStyle:string};
    dramaStage?: string;
    dramaShotId?: string;
    dramaVideoSource?: {
        nodeId: string;
        revisionId?: string;
        shot: string;
        referenceKeys: string[];
        referenceBaseline?: string;
        /** Last applied execution settings, excluding runtime job IDs. */
        productionBaseline?:string;
        aspectRatio?:string;
        visualStyle?: string;
        prompt: string;
        basePrompt?: string;
        seconds?: string;
        promptShot?: string;
        productionSnapshot?: import("@/features/canvas-assistant/drama-pipeline-media").DramaVideoProductionSnapshot;
    };
    dramaAssetReferences?: import("@/features/canvas-assistant/canvas-drama-pipeline").DramaAssetReference[];
    targetEpisodes?: number;
    sourceFilename?: string;
    revision?: number;
    /** User-saved text body snapshots. Kept out of generation fingerprints. */
    textVersions?: { id: string; createdAt: string; content: string; note?: string; source: "manual" | "restore-backup" | "confirmation" }[];
    videoFrame?: { sourceNodeId: string; timeMs: number };
    audioExtraction?: { sourceNodeId: string; sourceBlobId: string };
    audioTrim?: { sourceNodeId: string; startMs: number; endMs: number };
    content?: string;
    composerContent?: string;
    prompt?: string;
    status?: CanvasNodeStatus;
    errorDetails?: string;
    fontSize?: number;
    generationMode?: CanvasGenerationMode;
    generationType?: CanvasImageGenerationType;
    model?: string;
    reasoningEffort?: "auto" | "low" | "medium" | "high" | "xhigh";
    size?: string;
    /** Versioned editable BBox layout draft attached to an empty image node. */
    bboxLayout?: import("@/lib/canvas/bbox-layout").BBoxLayout;
    quality?: string;
    background?: string;
    count?: number;
    textCount?: number;
    /** User's selection on Config nodes, not automatically inherited by unrelated nodes. */
    skillBinding?: import("@/features/skills/types").SkillBinding;
    /** Immutable version snapshot attached to generated text for deterministic retries. */
    skillRun?: import("@/features/skills/skill-manual").AppliedSkillSnapshot | import("@/features/skills/skill-auto").AutoSkillSnapshot;
    /** Small, persisted read-only Skill tool audit summary, not intermediate model content. */
    skillTrace?: import("@/features/skills/skill-auto").SkillTraceEvent[];
    skillMetrics?: import("@/features/skills/skill-auto").SkillRunMetrics;
    seconds?: string;
    vquality?: string;
    generateAudio?: string;
    watermark?: string;
    videoMode?: "text_to_video" | "first_frame" | "first_last_frame" | "omni_reference";
    mediaMode?: import("@/services/media-capabilities").MediaModeId;
    videoRatio?: string;
    returnLastFrame?: string;
    videoReferences?: CanvasVideoReference[];
    videoRequest?: Omit<import("@/services/api/video").VideoGenerationRequest, "references"> & { references: CanvasVideoReference[] };
    videoTask?: CanvasVideoTask;
    lastFrameUrl?: string;
    /** Perf fixture only: a static same-origin poster shown without starting video playback. */
    perfStaticPosterUrl?: string;
    /** Perf-only marker for an ephemeral 20-node backend progress load scenario. */
    perfSimulatedProgress?: boolean;
    lastFrame?: { storageKey: string; url: string; width: number; height: number; bytes: number; mimeType: string };
    videoDownloadError?: string;
    audioVoice?: string;
    audioFormat?: string;
    audioSpeed?: string;
    audioInstructions?: string;
    references?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    /** Legacy 420x236 generated video was sized from the poster or native metadata. */
    legacyVideoAspectRecovered?: boolean;
    freeResize?: boolean;
    images?: CanvasNodeImage[];
    primaryImageId?: string;
    storageKey?: string;
    mask?: CanvasImageMask;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    groupId?: string;
    shotGroup?: { shots: CanvasShot[] };
    interactive?: boolean; // Plugin node interaction/move state; see CanvasNodeDefinition.interactionToggle.
    /** Provenance of any durable ComfyUI artifact (single V2 contract; no legacy fields). */
    /** SQLite JobCoordinator output from a non-Comfy model job. */
    modelArtifact?: {jobId:string;artifactId:string;sourceNodeId:string;
        kind:"image"|"audio"|"text"|"video";model:string};
    comfyArtifact?: { runId: string; artifactId: string; workflowNodeId: string; portId: string;
        kind: "image" | "video" | "audio" | "text"; index: number };
    /** Durable workflow run observation, independent of whether its inspector is mounted. */
    comfyExecution?: { runId?: string; status: string; error?: string };
    /** Phase A mock ports; real templates will resolve ports from immutable revisions. */
    comfyPorts?: CanvasPortDescriptor[];
    /** Immutable ComfyUI template reference; API graph bytes reside in template storage. */
    comfyWorkflow?: {
        templateId: string;
        templateRevision: string;
        instanceId?: string;
        bindingState: "bound" | "needs-instance-binding" | "incompatible";
        inputOverrides: Record<string, unknown>;
        mediaMode?: import("@/services/media-capabilities").MediaModeId;
        previewBinding?: {protocol:"kj-preview";nodeId:string};
        lastRunId?: string;
    };
    /** A media-channel node may pin a Comfy preset directly without adding a graph node. */
    /** Derived canvas preview only; never used as workflow generation input. */
    comfyMediaPreviewRatio?: string;
    comfyMediaPreset?: {
        templateId:string;templateRevision:string;instanceId?:string;
        mediaMode?: import("@/services/media-capabilities").MediaModeId;
        overrides:Record<string,unknown>;
        slots:Record<string,{nodeId:string;imageId?:string}>;
        lastRunId?:string;
    };
    comfyMediaPresetCache?: Record<string,NonNullable<CanvasNodeMetadata["comfyMediaPreset"]>>;
    /** Per-mode Comfy workflow selection for the multi-capability Config node. */
    comfyWorkflowSelections?: Partial<Record<"image"|"video"|"audio",NonNullable<CanvasNodeMetadata["comfyMediaPreset"]>>>;
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    position: Position;
    width: number;
    height: number;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
    /** Missing port IDs preserve the exact legacy canvas connection behavior. */
    fromPortId?: string;
    toPortId?: string;
};

export type CanvasAssistantReference = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    dataUrl?: string;
    storageKey?: string;
    text?: string;
};

export type CanvasAssistantImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
};

export type CanvasAssistantMessage = {
    id: string;
    role: "user" | "assistant" | "system" | "tool" | "error";
    title?: string;
    text: string;
    meta?: string;
    detail?: unknown;
    references?: CanvasAssistantReference[];
    historyQuote?: {text:string;label:string;sourceRequestId?:string;sourceTurnMessageId?:string;localSourceMessageId?:string};
};

export type CanvasAssistantSession = {
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    createdAt: string;
    updatedAt: string;
};

export type ConnectionHandle = {
    nodeId: string;
    handleType: "source" | "target";
    portId?: string;
};

export type SelectionBox = {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    additive: boolean;
    initialSelectedNodeIds: string[];
};

export type ContextMenuState =
    | {
          type: "node";
          x: number;
          y: number;
          nodeId: string;
      }
    | {
          type: "connection";
          x: number;
          y: number;
          connectionId: string;
      };
