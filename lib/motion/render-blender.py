"""Render project frames in order, under Blender or its standalone bpy module."""
from math import floor
from pathlib import Path
import sys
import bpy

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
source, target, width, height, fps = args
bpy.ops.wm.open_mainfile(filepath=source, use_scripts=False, load_ui=False)
scene = bpy.context.scene
render = scene.render
render.resolution_x, render.resolution_y = int(width), int(height)
render.resolution_percentage = 100
render.image_settings.file_format = "PNG"
render.image_settings.color_mode = "RGB"
render.use_file_extension = True
# Preserve wall time when the project and the original .blend use different fps.
rate = render.fps / render.fps_base / float(fps)
count = max(1, round((scene.frame_end - scene.frame_start + 1) / rate))
for i in range(count):
    frame = min(scene.frame_end, scene.frame_start + i * rate)
    scene.frame_set(floor(frame), subframe=frame % 1)
    render.filepath = str(Path(target) / f"frame-{i:06d}.png")
    bpy.ops.render.render(write_still=True)
