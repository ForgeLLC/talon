import { zipSync, strToU8 } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
const header = '<?xml version="1.0" encoding="utf-8"?>';
const manifest =
  header +
  '<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="tr-TR" Id="talon-editor" Version="0.3.0" Publisher="talon-local"/><DisplayName>Talon Editör</DisplayName><Description xml:space="preserve">Yerel proje simgelerini ve terminal ortamını gösterir.</Description><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.93.0"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>';
writeFileSync(
  "editor/talon-editor.vsix",
  zipSync({
    "extension.vsixmanifest": strToU8(manifest),
    "[Content_Types].xml": strToU8(
      header +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="cjs" ContentType="application/javascript"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>',
    ),
    "extension/package.json": readFileSync("editor/package.json"),
    "extension/entry.cjs": readFileSync("editor/entry.cjs"),
  }),
);
