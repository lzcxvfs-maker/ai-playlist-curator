from fastapi import APIRouter
from . import agent, agent_config, official

router = APIRouter(prefix='/api')

@router.get('/agent/config')
def agent_status():
    return agent_config.config_status()

@router.post('/agent/config')
def agent_save(request: agent_config.ModelConfig):
    return agent_config.save_config(request)

@router.delete('/agent/config')
def agent_clear():
    return agent_config.clear_config()

@router.post('/agent/test')
def agent_test():
    return agent_config.test_connection()

@router.post('/agent/chat')
def agent_chat(request: agent.ChatRequest):
    return agent.chat(request)

@router.get('/netease/official/config')
def official_status():
    return official.config_status()

@router.post('/netease/official/config')
def official_save(request: official.OfficialConfig):
    return official.save_config(request)

@router.delete('/netease/official/config')
def official_clear():
    return official.clear_config()

@router.get('/netease/official/probe')
def official_probe():
    return official.diagnostic()

@router.post('/netease/official/login')
def official_login():
    return official.diagnostic(login=True)
