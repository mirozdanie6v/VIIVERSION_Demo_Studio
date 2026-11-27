import json, os, subprocess, re, textwrap
from pathlib import Path
from PIL import Image, ImageChops, ImageStat
d=Path(os.environ.get('AWG_DIR','artifacts/awg-v2'))
t=json.loads((d/'timeline.json').read_text())
r=json.loads((d/'record-report.json').read_text())
p=json.loads((d/'preflight-report.json').read_text())
assert r['passed'] and p['passed']
start=t['start']; duration=t['end']-start
def cmd(args): subprocess.run(args,check=True)
def ass_time(x):
    n=round(max(0,x)*100);h,n=divmod(n,360000);m,n=divmod(n,6000);s,c=divmod(n,100)
    return f'{h}:{m:02}:{s:02}.{c:02}'
def cue_chunks(text):
    # 1–2 lines, never break a word.
    words=text.split(); chunks=[]; lines=[]; line=''
    for word in words:
        if line and len(line+' '+word)>30:
            lines.append(line);line=''
            if len(lines)==2:chunks.append(lines);lines=[]
        line=(line+' '+word).strip()
    if line:lines.append(line)
    if lines:chunks.append(lines)
    return chunks
header="""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes
WrapStyle: 2
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Bottom,DejaVu Sans,46,&H00FFFFFF,&H00FFFFFF,&H200B1420,&H200B1420,-1,0,0,0,100,100,0,0,3,7,0,2,55,55,150,1
Style: Top,DejaVu Sans,46,&H00FFFFFF,&H00FFFFFF,&H200B1420,&H200B1420,-1,0,0,0,100,100,0,0,3,7,0,8,55,55,112,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
events=[]; inputs=[]; filters=[]; labels=[]
for i,s in enumerate(t['segments']):
    begin=s['start']-start; audio=s['voiceDuration']
    assert begin>=-0.001 and begin+audio<=duration+0.3
    inputs+=['-i',str(d/'voices'/f"{s['id']}.mp3")]
    filters.append(f'[{i+1}:a]aresample=48000,adelay={round(begin*1000)}:all=1[a{i}]');labels.append(f'[a{i}]')
    chunks=cue_chunks(s['text']);weights=[sum(len(line) for line in ch) for ch in chunks];total=sum(weights);at=begin
    style='Top' if s['id'] in ('form','request','specs') else 'Bottom'
    for j,ch in enumerate(chunks):
        end=begin+audio if j==len(chunks)-1 else at+audio*weights[j]/total
        events.append(f'Dialogue: 0,{ass_time(at)},{ass_time(end)},{style},,0,0,0,,'+r'\N'.join(ch));at=end
(d/'captions.ass').write_text(header+'\n'.join(events)+'\n')
filters.append(''.join(labels)+f'amix=inputs={len(labels)}:duration=longest:normalize=0,alimiter=limit=0.95,apad[audio]')
ass=str(d/'captions.ass')
filters.append(f"[0:v]scale=1080:1920:flags=lanczos,setsar=1,ass='{ass}'[v]")
out=d/'AutoWorld_Georgia_Premium_RU_v2.mp4'
cmd(['ffmpeg','-hide_banner','-loglevel','error','-y','-ss',str(start),'-i',str(d/'capture.webm'),*inputs,'-filter_complex',';'.join(filters),'-map','[v]','-map','[audio]','-t',str(duration),'-r','30','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',str(out)])
probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(out)]))
v=next(x for x in probe['streams'] if x['codec_type']=='video')
assert (v['width'],v['height'])==(1080,1920)
assert any(x['codec_type']=='audio' for x in probe['streams'])
assert abs(float(probe['format']['duration'])-duration)<1
# Inspect actual rendered frames against screenshots from the verified browser.
# Ignore caption regions and use a center crop; fail rather than publish blank frames.
results=[]; thumbs=[]
for s in t['segments']:
    at=s['start']-start+min(2.0,s['voiceDuration']/2)
    target=d/f"final-{s['id']}.png"
    cmd(['ffmpeg','-hide_banner','-loglevel','error','-y','-ss',str(at),'-i',str(out),'-frames:v','1',str(target)])
    a=Image.open(d/f"record-{s['id']}.png").convert('RGB').resize((540,960))
    b=Image.open(target).convert('RGB').resize((540,960))
    crop=(24,245,516,760)
    avg=sum(ImageStat.Stat(ImageChops.difference(a.crop(crop),b.crop(crop))).mean)/3
    results.append({'scene':s['id'],'time':at,'meanPixelDifference':round(avg,2)})
    assert avg<42, f'Rendered scene does not match verified screen: {s["id"]} {avg}'
    thumbs.append(b.resize((180,320)))
sheet=Image.new('RGB',(180*4,320*3),'white')
for i,thumb in enumerate(thumbs):sheet.paste(thumb,((i%4)*180,(i//4)*320))
sheet.save(d/'final-contact-sheet.jpg',quality=94)
(d/'final-report.json').write_text(json.dumps({'passed':True,'duration':duration,'size':out.stat().st_size,'resolution':[1080,1920],'scenes':results},indent=2))
print('FINAL_QA_PASS',duration,out)
