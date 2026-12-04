#!/bin/bash
# usage: tts.sh out.wav "ssml body"
H=${AIDH_DEP_SPEECH_TTS_HOST%:443}
curl -sS -o "$1" -w '%{http_code}\n' -X POST "https://$H/cognitiveservices/v1" \
 -H "Ocp-Apim-Subscription-Key: $AIDH_DEP_SPEECH_KEY" -H "Content-Type: application/ssml+xml" \
 -H "X-Microsoft-OutputFormat: riff-16khz-16bit-mono-pcm" -H "User-Agent: vt" \
 --data-binary "<speak version='1.0' xml:lang='en-US'><voice name='en-US-JennyNeural'>$2</voice></speak>"
