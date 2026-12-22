declare module 'multer' {
  export interface DiskStorageOptions {
    destination?:
      | string
      | ((
          req: any,
          file: { fieldname: string; originalname: string; mimetype: string },
          callback: (error: Error | null, destination: string) => void,
        ) => void);
    filename?: (
      req: any,
      file: { fieldname: string; originalname: string; mimetype: string },
      callback: (error: Error | null, filename: string) => void,
    ) => void;
  }

  export function diskStorage(options: DiskStorageOptions): any;
  export function memoryStorage(): any;
}
