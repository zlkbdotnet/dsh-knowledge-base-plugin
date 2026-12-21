param([string]$Src, [string]$Dst)
# 用 Word 把 .doc 另存为 .docx。只做这一件事，尽量避免任何交互。
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try { $word.Options.DoNotPromptForConvert = $true } catch { }
try {
  $doc = $word.Documents.Open($Src, $false, $true, $false)
  $doc.SaveAs2($Dst, 16)
  $doc.Close(0)
  $word.Quit()
  exit 0
} catch {
  try { $doc.Close(0) } catch { }
  try { $word.Quit() } catch { }
  exit 1
}
