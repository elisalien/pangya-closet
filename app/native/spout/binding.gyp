{
  "targets": [{
    "target_name": "spout",
    "conditions": [["OS=='win'", {
      "sources": [
        "spout.cc",
        "spout2/SpoutDX.cpp",
        "spout2/SpoutDirectX.cpp",
        "spout2/SpoutSenderNames.cpp",
        "spout2/SpoutSharedMemory.cpp",
        "spout2/SpoutFrameCount.cpp",
        "spout2/SpoutCopy.cpp",
        "spout2/SpoutUtils.cpp"
      ],
      "defines": ["NOMINMAX", "_CRT_SECURE_NO_WARNINGS"],
      "libraries": ["d3d11.lib", "dxgi.lib", "winmm.lib", "shlwapi.lib", "user32.lib", "gdi32.lib"],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "ExceptionHandling": 1,
          "AdditionalOptions": ["/wd4828"]
        }
      }
    }]]
  }]
}
