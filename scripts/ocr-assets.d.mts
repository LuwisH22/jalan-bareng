export declare const OCR_LANGS: string[];
export declare const OCR_CORES: string[];
export declare function ocrFiles(root: string): { rel: string; from: string }[];
export declare function ocrVersion(root: string): string;
export declare function ocrSizes(root: string): Record<string, number>;
