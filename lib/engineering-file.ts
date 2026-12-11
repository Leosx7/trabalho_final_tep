import { validatedFile, FileInputError } from "./workspace-file-input";

export const engineeringFileAccept = ".pdf,.jpg,.jpeg,.png,.rar";
export const engineeringFileError =
  "Anexe somente PDF, JPG, PNG ou RAR, até 10 MB por arquivo.";

export function isEngineeringFile(file: File) {
  return (
    file.size > 0 &&
    file.size <= 10 * 1024 * 1024 &&
    /^[\p{L}\p{N} _()-]{1,160}\.(pdf|jpe?g|png|rar)$/iu.test(file.name)
  );
}

export async function validatedEngineeringFile(file: FormDataEntryValue | null) {
  if (!file || typeof file === "string" || !isEngineeringFile(file))
    throw new FileInputError(engineeringFileError);
  return validatedFile(file);
}
