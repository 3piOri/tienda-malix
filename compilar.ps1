Remove-Item "todo.xml" -ErrorAction SilentlyContinue

"<proyecto>" | Out-File -Encoding utf8 "todo.xml"

$excludeDirs = @("node_modules", ".git", "dist", "build", ".next")

Get-ChildItem -Recurse -File -Include *.html,*.js,*.css | Where-Object {
  $pathParts = $_.FullName.Split([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
  -not ($excludeDirs | Where-Object { $pathParts -contains $_ })
} | ForEach-Object {
  "<archivo nombre=`"$($_.Name)`" ruta=`"$($_.FullName)`">" | Add-Content -Encoding utf8 "todo.xml"
  $content = Get-Content $_.FullName -Raw -ErrorAction SilentlyContinue
  if ($null -ne $content) {
    $content | Add-Content -Encoding utf8 "todo.xml"
  }
  "</archivo>" | Add-Content -Encoding utf8 "todo.xml"
}

"</proyecto>" | Add-Content -Encoding utf8 "todo.xml"
Write-Host "Listo! todo.xml creado" -ForegroundColor Green

*/ ./compilar.ps1 */