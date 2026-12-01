import { CommonModule } from "@angular/common";
import { HttpClient, HttpParams } from "@angular/common/http";
import { Component, OnInit, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TASKMIND_API_URL } from "./clerk-config";
interface Expense { id:number; name:string; amount:string; category:string; expenseDate:string; notes:string|null; createdAt:string; updatedAt:string; }
@Component({selector:"app-expenses",standalone:true,imports:[CommonModule,FormsModule],templateUrl:"./expenses.component.html",styleUrl:"./expenses.component.scss"})
export class ExpensesComponent implements OnInit {
 private http=inject(HttpClient); private api=TASKMIND_API_URL+"/api/expenses";
 expenses:Expense[]=[]; name=""; amount:number|null=null; category="Food"; expenseDate=new Date().toLocaleDateString("en-CA"); notes=""; search=""; editingId:number|null=null; loading=false; saving=false; error=""; message="";
 readonly categories=["Food","Transport","Shopping","Bills","Health","Education","Entertainment","Travel","Other"];
 get total():number{return this.expenses.reduce((s,x)=>s+Number(x.amount),0);}
 get currentMonthTotal():number{const n=new Date();return this.expenses.filter(x=>{const d=new Date(x.expenseDate+"T00:00:00");return d.getMonth()===n.getMonth()&&d.getFullYear()===n.getFullYear();}).reduce((s,x)=>s+Number(x.amount),0);}
 ngOnInit():void{this.load();}
 load():void{this.loading=true;let params=new HttpParams();if(this.search.trim())params=params.set("q",this.search.trim());this.http.get<{expenses:Expense[]}>(this.api,{params}).subscribe({next:r=>{this.expenses=r.expenses;this.loading=false;},error:e=>{this.loading=false;this.error=e?.error?.error||"Could not load expenses.";}});}
 submit():void{const name=this.name.trim();if(!name||!this.amount||this.amount<=0||!this.category||!this.expenseDate||this.saving)return;this.saving=true;this.error="";this.message="";const payload={name,amount:Number(this.amount).toFixed(2),category:this.category,expenseDate:this.expenseDate,notes:this.notes.trim()};const req=this.editingId===null?this.http.post<{expense:Expense}>(this.api,payload):this.http.patch<{expense:Expense}>(this.api+"/"+this.editingId,payload);req.subscribe({next:r=>{this.expenses=this.editingId===null?[r.expense,...this.expenses]:this.expenses.map(x=>x.id===r.expense.id?r.expense:x);this.expenses.sort((a,b)=>b.expenseDate.localeCompare(a.expenseDate)||b.id-a.id);this.resetForm();this.saving=false;this.message="Expense saved.";},error:e=>{this.saving=false;this.error=e?.error?.error||"Could not save expense.";}});}
 edit(x:Expense):void{this.editingId=x.id;this.name=x.name;this.amount=Number(x.amount);this.category=x.category;this.expenseDate=x.expenseDate;this.notes=x.notes??"";this.error="";this.message="";window.scrollTo({top:0,behavior:"smooth"});}
 remove(x:Expense):void{if(!window.confirm("Delete this expense?"))return;this.http.delete<{deleted:boolean}>(this.api+"/"+x.id).subscribe({next:()=>{this.expenses=this.expenses.filter(y=>y.id!==x.id);this.message="Expense deleted.";},error:e=>this.error=e?.error?.error||"Could not delete expense."});}
 resetForm():void{this.editingId=null;this.name="";this.amount=null;this.category="Food";this.expenseDate=new Date().toLocaleDateString("en-CA");this.notes="";}
 searchExpenses():void{this.load();}
 currency(v:number):string{return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(v);}
}