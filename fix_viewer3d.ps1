$content = Get-Content 'd:\stl_to_png\static\viewer3d.js' -Raw
$old = '/* Distinct part colors for visual differentiation */'
$new = @"
/* Neutral color for all parts initially - users click to assign colors */
const NEUTRAL_COLOR = [0.75, 0.75, 0.75]; // Silver gray

/* Distinct part colors (used only for Randomize feature) */
"@
$content = $content.Replace($old, $new)
Set-Content 'd:\stl_to_png\static\viewer3d.js' -Value $content -NoNewline
Write-Host "Done"
