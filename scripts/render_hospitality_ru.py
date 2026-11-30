#!/usr/bin/env python3
"""Render two verified public hospitality UI walkthroughs, with timed Russian narration."""
import asyncio, json, os, pathlib, subprocess, time, urllib.request, urllib.parse, textwrap
from playwright.async_api import async_playwright
import edge_tts

OUT=pathlib.Path("hospitality-output").resolve()
OUT.mkdir(exist_ok=True)
PROJECTS=[
  {"slug":"the-cloud","title":"THE CLOUD","subtitle":"Мини-приложение для ресторанов и баров","url":"https://thecloud.viiversion.com/","bg":"0x111923","scenes":[
    ("home",None,None,"Представляем Зэ Клауд — мини-приложение ресторана. Гость открывает его на смартфоне без установки.","Мини-приложение гостя"),
    ("button","Позиции",None,"Гость выбирает атмосферу вечера, знакомится с зонами и планирует визит.","Выбор атмосферы и зоны"),
    ("button","Бронировать",None,"В одном интерфейсе он выбирает дату, время и количество гостей для бронирования.","Бронирование столика"),
    ("button","AI",None,"Встроенный ИИ-консультант помогает с выбором места и отвечает на вопросы. Разработка компании Ви-ай-Версион.","ИИ-консультант")
  ]},
  {"slug":"lume","title":"LUME","subtitle":"Мини-приложение для ресторанов и баров","url":"https://lume.viiversion.com/","bg":"0x171512","scenes":[
    ("home",None,None,"Люм — цифровая витрина ресторана и бара. Гость открывает её прямо на смартфоне, без установки приложения.","Приложение под брендом заведения"),
    ("link","Explore menu",None,"В меню можно познакомиться с блюдами и напитками, а также изучить их описание и стоимость.","Меню и предложения"),
    ("link","Reserve",None,"Здесь же гость переходит к резервированию столика. Единый путь от знакомства с заведением до заявки. Разработка Ви-ай-Версион.","Резервирование столика")
  ]}
]
def run(args):
    subprocess.run([str(a) for a in args],check=True)
def probe(path):
    return json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-show_format","-of","json",str(path)]))
def duration(path): return float(probe(path)["format"]["duration"])
def ass_time(t):
    v=max(0,round(t*100)); return f"{v//360000}:{v//6000%60:02}:{v//100%60:02}.{v%100:02}"
def esc(s): return s.replace("\\","\\\\").replace("{","\\{").replace("}","\\}").replace("\n","\\N")
def wrap(s): return "\n".join(textwrap.wrap(s,width=42,break_long_words=False))
def filterpath(p): return str(p).replace("\\","\\\\").replace(":","\\:").replace("'","\\'")
async def speech(text, file):
    key=os.getenv("ELEVENLABS_API_KEY","")
    voice=next((os.getenv(k) for k in ("ELEVENLABS_VOICE_ID_RU_RU","ELEVENLABS_VOICE_ID_RU","ELEVENLABS_VOICE_ID") if os.getenv(k)),None)
    if key and voice:
        model=os.getenv("ELEVENLABS_MODEL","eleven_multilingual_v2") or "eleven_multilingual_v2"
        url="https://api.elevenlabs.io/v1/text-to-speech/"+urllib.parse.quote(voice,safe="")+"?output_format=mp3_44100_128"
        payload={"text":text,"model_id":model,"voice_settings":{"stability":0.5,"similarity_boost":0.75}}
        req=urllib.request.Request(url,data=json.dumps(payload).encode(),headers={"xi-api-key":key,"Content-Type":"application/json"},method="POST")
        with urllib.request.urlopen(req,timeout=60) as res: file.write_bytes(res.read())
        return "ElevenLabs configured presenter"
    await edge_tts.Communicate(text,voice="ru-RU-SvetlanaNeural",rate="-2%",pitch="-2Hz").save(str(file))
    return "Russian neural voice (SvetlanaNeural; not the configured ElevenLabs presenter)"
async def render(project):
    d=OUT/project["slug"]; d.mkdir(exist_ok=True)
    audio=[]; providers=[]
    for i,scene in enumerate(project["scenes"]):
        p=d/f"voice-{i}.mp3"
        providers.append(await speech(scene[3],p))
        audio.append((p,duration(p)))
    timings=[]
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(headless=True)
        context=await browser.new_context(viewport={"width":430,"height":932},device_scale_factor=1,is_mobile=True,has_touch=True,locale="ru-RU",record_video_dir=str(d/"capture"),record_video_size={"width":430,"height":932})
        page=await context.new_page(); start=time.monotonic()
        await page.goto(project["url"],wait_until="domcontentloaded",timeout=30000)
        await page.wait_for_timeout(1200)
        for i,(kind,target,_,spoken,caption) in enumerate(project["scenes"]):
            if kind!="home":
                loc=page.get_by_role(kind,name=target,exact=True).first
                await loc.wait_for(state="visible",timeout=15000)
                await loc.click(timeout=15000)
                await page.wait_for_timeout(550)
            await page.screenshot(path=str(d/f"qa-{i}.png"),full_page=False)
            offset=time.monotonic()-start
            timings.append({"start":offset,"duration":audio[i][1],"caption":caption,"spoken":spoken,"provider":providers[i]})
            await page.wait_for_timeout(round((audio[i][1]+0.35)*1000))
        await page.wait_for_timeout(1800)
        video=page.video
        await context.close(); await browser.close()
        capture=pathlib.Path(await video.path())
    raw_dur=duration(capture)
    voice_end=max(t["start"]+t["duration"] for t in timings)
    total=max(raw_dur,voice_end+2.0)
    ass=d/"captions.ass"
    header="""[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 2
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,29,&H00FFFFFF,&H00FFFFFF,&H00171923,&H00171923,0,0,0,0,100,100,0,0,1,1,0,2,45,45,46,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    cues=[]
    for t in timings:
        words=t["spoken"].split()
        groups=[" ".join(words[j:j+7]) for j in range(0,len(words),7)]
        counts=[len(x.replace(" ","")) for x in groups]
        cursor=t["start"]
        for group,n in zip(groups,counts):
            end=cursor+t["duration"]*n/sum(counts)
            cues.append(f"Dialogue: 0,{ass_time(cursor)},{ass_time(end)},Default,,0,0,0,,{esc(wrap(group))}")
            cursor=end
    cues.append(f"Dialogue: 0,{ass_time(voice_end+0.2)},{ass_time(total)},Default,,0,0,0,,VIIVERSION · Разработка Mini App")
    ass.write_text(header+"\n".join(cues)+"\n",encoding="utf-8")
    title=d/"title.txt"; title.write_text(project["title"],encoding="utf-8")
    subtitle=d/"subtitle.txt"; subtitle.write_text(project["subtitle"],encoding="utf-8")
    vf=(f"scale=-2:970:flags=lanczos,pad=720:1280:(ow-iw)/2:145:color={project['bg']},"
        f"tpad=stop_mode=clone:stop_duration={max(0,total-raw_dur)+0.15:.3f},fps=25,"
        f"drawtext=font='DejaVu Sans':textfile='{filterpath(title)}':fontcolor=white:fontsize=43:x=(w-text_w)/2:y=36,"
        f"drawtext=font='DejaVu Sans':textfile='{filterpath(subtitle)}':fontcolor=0xD2D3D4:fontsize=22:x=(w-text_w)/2:y=94,"
        f"subtitles='{filterpath(ass)}'")
    ff=["ffmpeg","-y","-v","warning","-i",capture]
    for p,_ in audio: ff+=["-i",p]
    filters=[]
    for i,t in enumerate(timings):
        filters.append(f"[{i+1}:a]aresample=48000,adelay={round(t['start']*1000)}:all=1[a{i}]")
    filters.append("".join(f"[a{i}]" for i in range(len(audio)))+f"amix=inputs={len(audio)}:duration=longest:normalize=0,highpass=f=70,acompressor=threshold=0.12:ratio=2.0,loudnorm=I=-16:TP=-1.5:LRA=7,apad[voice]")
    final=OUT/f"{project['slug']}-ru.mp4"
    run(ff+["-vf",vf,"-filter_complex",";".join(filters),"-map","0:v","-map","[voice]","-t",f"{total:.3f}","-c:v","libx264","-preset","fast","-crf","21","-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-movflags","+faststart",final])
    meta=probe(final); video_stream=next(x for x in meta["streams"] if x["codec_type"]=="video"); audio_stream=next(x for x in meta["streams"] if x["codec_type"]=="audio")
    assert video_stream["codec_name"]=="h264" and (video_stream["width"],video_stream["height"])==(720,1280)
    assert audio_stream["codec_name"]=="aac" and float(meta["format"]["duration"])>=voice_end
    run(["ffmpeg","-v","error","-i",final,"-f","null","-"])
    (d/"qa.json").write_text(json.dumps({"source":project["url"],"voice_providers":providers,"duration":meta["format"]["duration"],"size":final.stat().st_size,"timings":timings,"streams":meta["streams"]},ensure_ascii=False,indent=2),encoding="utf-8")
    print(f"Verified {final.name}: {meta['format']['duration']} seconds; {final.stat().st_size} bytes; {providers[0]}",flush=True)
async def main():
    for project in PROJECTS: await render(project)
if __name__=="__main__": asyncio.run(main())
