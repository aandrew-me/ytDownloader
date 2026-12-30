import type YTDlpWrapClass from "yt-dlp-wrap-plus";
import type { ChildProcess, SpawnSyncReturns, ExecException } from "child_process";
import type { Stats } from "fs";

/** Main-process references only. Signed URLs and cookies never enter a media selection. */
type BrowserMediaAttempt = { id: string; playing: boolean; count: number };
type BrowserMediaChoice = { height?: number; bandwidth?: number; duration?: number; audio: string[]; preferredAudio?: number };
type BrowserMediaSource = {
	id: string; title: string; kind: "file" | "hls" | "dash" | "mse"; host: string;
	format?: string; size?: number; duration?: number; thumb?: string;
	choices?: BrowserMediaChoice[]; preferredQuality?: number; error?: string;
};
type BrowserMediaSelection = { id: string; sourceId: string; quality: number; audio: number; follow?: boolean };
type BrowserMediaJob = BrowserMediaSelection & { jobId: string; directory: string; template?: string };
type BrowserMediaFailure = {
	status: number; kind: BrowserMediaSource["kind"]; playlist: boolean;
	position?: number; total?: number; height?: number; retryAfter: boolean;
};
type BrowserMediaProgress = { jobId: string; bytes: number; percent: number; retrySeconds?: number; rate?: number; waiting?: boolean; seconds?: number; done?: number; total?: number; canSave?: boolean };

type format = {
    vcodec?: string,
    acodec?: string,
    ext: string,
    filesize?: number,
    format_id: string,
    format_note: string,
    height: number,
    resolution: string,
    video_ext: string,
    audio_ext: string,
    filesize_approx?: number,
    tbr: number,
    fps: number,
}

type info = {
    title: string,
    id: string,
    thumbnail: string,
    duration: number,
    formats: format[],
    extractor_key: string,
}

type YTDlpLibraryInstance = InstanceType<typeof YTDlpWrapClass>;

type YTDlpCancellation = {
    aborted: boolean;
    subscribe(abort: () => void): (() => void) | undefined;
};

type YTDlpWrapInstance = Omit<YTDlpLibraryInstance, "exec" | "execPromise"> & {
    canUseBreakMatchFilters(args: string[], cancellation?: YTDlpCancellation): Promise<boolean>;
    exec(
        args?: string[],
        options?: Parameters<YTDlpLibraryInstance["exec"]>[1],
        cancellation?: YTDlpCancellation,
    ): ReturnType<YTDlpLibraryInstance["exec"]>;
    execPromise(
        args?: string[],
        options?: Parameters<YTDlpLibraryInstance["execPromise"]>[1],
        cancellation?: YTDlpCancellation,
    ): Promise<string>;
};

/** Plain object exposed via contextBridge as window.electronAPI.YTDlpWrap */
interface YTDlpWrapBridge {
    new(binaryPath: string): YTDlpWrapInstance;
    downloadFromGithub: typeof YTDlpWrapClass.downloadFromGithub;
}

interface SpawnChildWrapper {
    stdout: { on(event: string, cb: (data: string) => void): void };
    stderr: { on(event: string, cb: (data: string) => void): void };
    ytDlpProcess: {
        spawnargs: string[];
        kill(signal?: string): void;
        readonly killed: boolean;
        readonly pid: number | undefined;
        stdout: { on(event: string, cb: (data: string) => void): void } | null;
        stderr: { on(event: string, cb: (data: string) => void): void } | null;
    };
    kill(signal?: string): void;
    readonly killed: boolean;
    on(event: string, cb: (...args: any[]) => void): void;
    once(event: string, cb: (...args: any[]) => void): void;
}

interface FsPromises {
    cp(src: string, dest: string, options: { recursive: boolean; dereference: boolean }): Promise<void>;
    copyFile(src: string, dest: string): Promise<void>;
    readFile(path: string, options?: { encoding?: BufferEncoding }): Promise<string | Buffer>;
    writeFile(path: string, data: any, options?: { encoding?: BufferEncoding }): Promise<void>;
    access(path: string, mode?: number): Promise<void>;
    unlink(path: string): Promise<void>;
    stat(path: string): Promise<Stats>;
    lstat(path: string): Promise<Stats>;
    mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
    readdir(path: string, options?: any): Promise<string[]>;
}

type SubscriptionDownloadOptions = {
    type: "video" | "audio";
    format: string;
    quality: string;
    codec: string;
    frameRate: string;
    audioLanguage: string;
    subtitles: string;
};

type Subscription = {
    id: string;
    url: string;
    directory: string;
    name: string;
    intervalMinutes: number;
    downloadOptions: SubscriptionDownloadOptions;
    title: string;
    enabled: boolean;
    lastCheckedAt: number | null;
    status: "idle" | "checking" | "downloading" | "scanning" | "error";
    pendingCount: number;
    error: string | null;
};

interface ElectronAPI {
    subscriptions: {
        list(): Promise<Subscription[]>;
        create(input: { url: string; directory: string; name?: string; intervalMinutes?: number; includeExisting?: boolean; downloadOptions?: SubscriptionDownloadOptions }): Promise<void>;
        update(id: string, changes: { directory?: string; name?: string; enabled?: boolean; intervalMinutes?: number; downloadOptions?: SubscriptionDownloadOptions }): Promise<void>;
        remove(id: string): Promise<void>;
        check(id: string): Promise<void>;
        scan(id: string): Promise<{ id: string; title: string; url: string }[]>;
        discardScan(id: string): Promise<void>;
        backfill(id: string, videoIds: string[]): Promise<void>;
        exportBackup(): Promise<boolean>;
        importBackup(): Promise<{ imported: number; skipped: number } | null>;
        pickDirectory(currentDirectory?: string): Promise<string | null>;
        onChange(listener: () => void): () => void;
    };
    shell: {
        openExternal(url: string): Promise<void>;
        openPath(path: string): Promise<string>;
        showItemInFolder(path: string): void;
    };
    ipcRenderer: {
		invoke(channel: "browser", action: "mediaSnapshot", arg: {url: string; cookies: boolean}): Promise<BrowserMediaAttempt | null>;
		invoke(channel: "browser", action: "mediaOptions", arg: BrowserMediaAttempt): Promise<BrowserMediaSource[] | {error: string}>;
		invoke(channel: "browser", action: "mediaAvailable", arg: BrowserMediaAttempt): Promise<boolean>;
		on(channel: "mediaReleased", listener: (event: unknown, data: {id: string}) => void): (...args: any[]) => void;
		invoke(channel: "browser", action: "mediaStart", arg: BrowserMediaJob): Promise<{inputs: string[]; direct: boolean; partial?: boolean; duration?: number} | {error: string; failure?: BrowserMediaFailure}>;
		invoke(channel: "browser", action: "mediaStop", arg: {jobId: string}): Promise<void>;
		invoke(channel: "browser", action: "mediaFinish", arg: {jobId: string; ext: string}): Promise<{path: string} | {error: string}>;
		on(channel: "mediaProgress", listener: (event: unknown, data: BrowserMediaProgress) => void): (...args: any[]) => void;
        invoke(channel: string, ...args: any[]): Promise<any>;
        send(channel: string, ...args: any[]): void;
        on(channel: string, listener: (event: any, ...args: any[]) => void): void;
        once(channel: string, listener: (event: any, ...args: any[]) => void): void;
        removeListener(channel: string, listener: (...args: any[]) => void): void;
    };
    clipboard: {
        readText(): string;
        writeText(text: string): Promise<boolean>;
    };
    YTDlpWrap: YTDlpWrapBridge;
    thumbnailArgs(format: string, enabled: boolean): string[];
    createThumbnailAttempt(args: string[]): {
        read(stream: "stdout" | "stderr", chunk: string): void;
        finish(failed: boolean, options?: { batch?: boolean; verifyRetry?: boolean; customArgCount?: number }): string[] | null;
        recovered(indices?: string[]): boolean;
        remainingRetries(): string[][];
        retryOptions(): string[] | undefined;
        replay(): NonNullable<ReturnType<ElectronAPI["createThumbnailAttempt"]>>;
        confirmedPath(): string;
    } | null;
    homedir: string;
    platform: string;
    tmpdir: string;
    join(...paths: string[]): string;
    mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
    accessSync(path: string, mode?: number): void;
    promises: FsPromises;
    existsSync(path: string): boolean;
    isMissingSync(path: string): boolean;
    cpSync(src: string, dest: string, options?: any): void;
    copyFileSync(src: string, dest: string, flags?: number): void;
    writeFileSync(path: string, data: any, options?: any): void;
    unlinkSync(path: string): void;
    readFileSync(path: string, options?: any): string | Buffer;
    readdirSync(path: string, options?: any): string[];
    statSync(path: string): Stats;
    lstatSync(path: string): Stats;
    realpathSync(path: string): string;
    execSync(command: string, options?: any): Buffer | string;
    spawn(command: string, args?: string[], options?: any): SpawnChildWrapper;
    spawnSync(command: string, args?: string[], options?: any): SpawnSyncReturns<Buffer>;
    exec(command: string, options: any, callback: (err: ExecException | null, stdout: string, stderr: string) => void): ChildProcess;
    env: Record<string, string | undefined>;
    getEnv(key: string): string | undefined;
    setEnv(key: string, value: string): void;
    constants: { W_OK: number; F_OK: number; R_OK: number; X_OK: number };
    isTest: boolean;
    windowsStore: boolean;
    execPath: string;
    __dirname: string;
    si: { graphics(): Promise<any> };
    crypto: {
        randomUUID(): string;
        randomBytes(size: number): Buffer;
    };
    rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
}

declare global {
    interface Window {
        electronAPI: ElectronAPI;
        __mockYtDlp?: YTDlpWrapInstance;
    }
}

export { format, info };