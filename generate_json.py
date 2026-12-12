import copy
import json
from pathlib import Path


def configure_media(workflow):
    nodes = {node["name"]: node for node in workflow["nodes"]}
    input_switch = nodes["Switch"]["parameters"]
    rules = input_switch["rules"]["values"]
    rules[0]["conditions"]["conditions"][0]["leftValue"] = "={{ !!$json.body.audio_file }}"
    rules[1]["conditions"]["conditions"][0]["leftValue"] = "={{ !!$json.body.image_base64 }}"
    input_switch["options"]["allMatchingOutputs"] = False

    vision_node = nodes["HTTP Request"]
    vision_node["parameters"]["jsonBody"] = """={{ JSON.stringify({
  model: 'qwen/qwen3.8-27b',
  messages: [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: 'You are Varun, an expert agricultural AI. Analyze this crop or farm image. '
            + $('Webhook').first().json.body.text + ' '
            + ($json.text ? 'The farmer said: ' + $json.text + ' ' : '')
            + 'Tell the farmer: 1) What you see 2) Any problems like disease, pest, or deficiency '
            + '3) What action to take. Be practical and simple. Reply in this language: '
            + $('Webhook').first().json.body.language
        },
        {
          type: 'image_url',
          image_url: { url: 'data:image/jpeg;base64,' + $('Webhook').first().json.body.image_base64 }
        }
      ]
    }
  ],
  reasoning_effort: 'none',
  max_completion_tokens: 500
}) }}"""

    transcript = "$('HTTP Request1').first().json.text"
    nodes["AI Agent1"]["parameters"]["text"] = (
        "={{ [$('Webhook').first().json.body.text, $json.text].filter(Boolean).join('\\n\\n') }}"
    )
    nodes["Respond to Webhook1"]["parameters"]["responseBody"] = (
        "={{ JSON.stringify({ output: $json.choices[0].message.content, "
        f"transcript: $('HTTP Request1').isExecuted ? {transcript} : undefined"
        " }) }}"
    )
    nodes["Respond to Webhook2"]["parameters"]["responseBody"] = (
        "={{ JSON.stringify({ assistant_reply: $json.output, type: 'audio_processing_complete', "
        f"transcript: {transcript}"
        " }) }}"
    )

    # Once Whisper finishes, send a combined recording and image to vision.
    image_rule = copy.deepcopy(rules[1])
    condition = image_rule["conditions"]["conditions"][0]
    condition["id"] = "701cb41d-622e-473f-acc9-aeb5c5498039"
    condition["leftValue"] = "={{ !!$('Webhook').first().json.body.image_base64 }}"
    route_name = "Image after transcription"
    route = {
        "parameters": {
            "rules": {"values": [image_rule]},
            "looseTypeValidation": True,
            "options": {"fallbackOutput": "extra"},
        },
        "type": nodes["Switch"]["type"],
        "typeVersion": nodes["Switch"]["typeVersion"],
        "position": [144, -64],
        "id": "435f63b6-6cc1-403e-a386-0e98c72a84de",
        "name": route_name,
    }
    if route_name in nodes:
        workflow["nodes"][workflow["nodes"].index(nodes[route_name])] = route
    else:
        workflow["nodes"].append(route)
    workflow["connections"]["HTTP Request1"] = {
        "main": [[{"node": route_name, "type": "main", "index": 0}]],
    }
    workflow["connections"][route_name] = {
        "main": [
            [{"node": "HTTP Request", "type": "main", "index": 0}],
            [{"node": "AI Agent1", "type": "main", "index": 0}],
        ],
    }


if __name__ == "__main__":
    data = json.loads(Path("My workflow (1).json").read_text(encoding="utf-8"))
    nodes = {node["name"]: node for node in data["nodes"]}
    nodes["AI Agent"]["parameters"]["text"] = "={{ $json.body.text }}"
    nodes["Simple Memory"]["parameters"]["sessionKey"] = "={{ $json.body.session_id }}"
    nodes["Simple Memory1"]["parameters"]["sessionKey"] = "={{ $('Webhook').first().json.body.session_id }}"
    configure_media(data)
    Path("Earthworm_Agent_Workflow.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
    print("Workflow generated successfully.")
