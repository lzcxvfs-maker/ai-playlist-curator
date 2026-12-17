from fastapi import APIRouter
from . import agent, agent_config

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
