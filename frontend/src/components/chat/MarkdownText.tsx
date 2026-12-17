import {Fragment,type ReactNode} from 'react';
import type {EntityLink} from '../../core/api';
import {entityLabel} from '../../core/navigation';

function plain(text:string,entities:EntityLink[],onLocate?:(id:string)=>void):ReactNode[] {
  const output:ReactNode[]=[];let cursor=0;
  while(cursor<text.length){const next=entities.filter(e=>e.label&&e.entity_id).map(e=>({e,index:text.indexOf(e.label,cursor)})).filter(e=>e.index>=0).sort((a,b)=>a.index-b.index||b.e.label.length-a.e.label.length)[0];
    if(!next){output.push(text.slice(cursor));break;}output.push(text.slice(cursor,next.index));output.push(<button className="entity-link" key={`${cursor}-${next.e.entity_id}`} data-locate-entity={next.e.entity_id} onClick={()=>onLocate?.(next.e.entity_id)}>{entityLabel(next.e)}</button>);cursor=next.index+next.e.label.length;}
  return output;
}
function inline(text:string,entities:EntityLink[],onLocate?:(id:string)=>void):ReactNode[] {
  const output:ReactNode[]=[];const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_)/g;let cursor=0;
  for(const match of text.matchAll(pattern)){const index=match.index!;output.push(...plain(text.slice(cursor,index),entities,onLocate));const value=match[0];output.push(value.startsWith('`')?<code key={index}>{value.slice(1,-1)}</code>:value.startsWith('**')||value.startsWith('__')?<strong key={index}>{plain(value.slice(2,-2),entities,onLocate)}</strong>:<em key={index}>{plain(value.slice(1,-1),entities,onLocate)}</em>);cursor=index+value.length;}
  output.push(...plain(text.slice(cursor),entities,onLocate));return output;
}
/** A deliberately small Markdown grammar. All untrusted text remains React text nodes. */
export function MarkdownText({text,entities=[],onLocate}:{text:string;entities?:EntityLink[];onLocate?:(id:string)=>void}) {
  const lines=text.replace(/\r\n?/g,'\n').split('\n'),blocks:ReactNode[]=[];let i=0;
  while(i<lines.length){const line=lines[i];if(!line.trim()){i++;continue;}const start=i;
    if(/^\s*```/.test(line)){const code:string[]=[];i++;while(i<lines.length&&!/^\s*```/.test(lines[i]))code.push(lines[i++]);if(i<lines.length)i++;blocks.push(<pre key={start}><code>{code.join('\n')}</code></pre>);continue;}
    const heading=/^(#{1,6})\s+(.+)$/.exec(line);if(heading){const Tag=`h${heading[1].length}` as 'h1';blocks.push(<Tag key={start}>{inline(heading[2],entities,onLocate)}</Tag>);i++;continue;}
    if(/^\s*(?:---+|\*\*\*+)\s*$/.test(line)){blocks.push(<hr key={start}/>);i++;continue;}
    if(/^\s*>\s?/.test(line)){const quote:string[]=[];while(i<lines.length&&/^\s*>/.test(lines[i]))quote.push(lines[i++].replace(/^\s*>\s?/,''));blocks.push(<blockquote key={start}><MarkdownText text={quote.join('\n')} entities={entities} onLocate={onLocate}/></blockquote>);continue;}
    const list=/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/.exec(line);if(list){const ordered=!!list[2],items:ReactNode[]=[];while(i<lines.length){const row=/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/.exec(lines[i]);if(!row||!!row[2]!==ordered)break;items.push(<li key={i}>{inline(row[3],entities,onLocate)}</li>);i++;}blocks.push(ordered?<ol key={start} start={Number(list[2])}>{items}</ol>:<ul key={start}>{items}</ul>);continue;}
    const paragraph=[line];i++;while(i<lines.length&&lines[i].trim()&&!/^\s*(?:#{1,6}\s|```|>|[-+*]\s|\d+[.)]\s|---+$)/.test(lines[i]))paragraph.push(lines[i++]);blocks.push(<p key={start}>{paragraph.map((part,index)=><Fragment key={index}>{index>0&&<br/>}{inline(part,entities,onLocate)}</Fragment>)}</p>);
  }
  return <div className="markdown-text">{blocks}</div>;
}
