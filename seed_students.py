import os
import re
from sqlalchemy.orm import Session
from database import SessionLocal
import models

data = """
2581026|Ryan Verma|A
2581156|Mohnish Budhwar|A
2581281|Sahil Singh|A
2581325|Sankalp Rawat|A
2581355|Kshitij|A
2581367|Trijal Mohan|A
2581368|Ankit Biswas|A
2581376|G. Om|A
2581430|Piyush Kumar|A
2581040|Ranveer Singh|B
2581069|Himanshu Sharma|C
2581077|Suryansh Rana|C
2581216|Mahir Sihag|C
2581258|Anirudh Arora|C
2581324|Kanhaiya Raj|C
2581378|Atharva Gill|C
2581428|Bipasha Banerjee|C
2581088|Tanish gupta|D
2581097|Rajguru Taliyan|D
2581221|Ayush Kumar|D
2581292|Om Pandey|D
2581295|Kashish Yadav|D
2581298|Prince|D
2581316|Veer Pratap Singh|D
2581329|Nikhil Kale|D
2581336|Bhavya Choudhary|D
2581340|Armaandeep Singh|D
2581370|Sanchita Jarwal|D
2581386|Krish Kumar|D
2581389|Saurav Singh Bisht|D
2581394|Omkar Dhal|D
2581401|Aarav Khatri|D
2581413|Rahul Gowthaman|D
2581440|Pratul Singh|D
2581116|Harsh Khatri|E
2581118|Harsh Prakash|E
2581125|Siddharth Garg|E
2581128|Piyush|E
2581244|Divyanshu Pruthi|E
2581253|Hirenveer Singh|E
2581353|Vidhur Gaur|E
2581398|Aryan Jain|E
2581137|Naman Mangla|F
2581147|Dhruv Bhalla|F
2581151|Pranad Sawkar|F
2581198|Priyanshu Rajput|F
2581246|Devansh Sharma|F
2581270|Raj Aryan Singh|F
2581283|Ojas Singh|F
2581302|Raunak Kumar|F
2581327|Lalit Verma|F
2581352|Ayush Chauhan|F
2581375|Vansh|F
2581385|Adarsh Ranjan|F
2581166|Yash Gupta|G
2581167|Rinku|G
2581168|Ayush Yadav|G
2581272|Krish Yadav|G
2581274|Sankalp Arora|G
2581308|Raghav Verma|G
2581321|Shivam|G
2581337|Bakhteyar Hassan|G
2581346|Amit Singh Bhati|G
2581377|Sahil beniwal|G
2581408|Satyam Kumar|G
2581409|Sahaj Preet Singh|G
2581414|Shivam Khanna|G
2581424|Ayush Sharma|G
2581445|Khwaish Soni|G
"""

def seed_students():
    db: Session = SessionLocal()
    try:
        lines = data.strip().split('\n')
        for line in lines:
            parts = line.split('|')
            if len(parts) == 3:
                urn, name, section = parts
                
                # Format email: name.ugXX@iilm.edu with dot separators
                clean_name = re.sub(r'[^a-zA-Z]+', '.', name).strip('.').lower()
                year = urn[:2] # e.g. 25
                email = f"{clean_name}.ug{year}@iilm.edu"
                
                existing = db.query(models.User).filter_by(urn=urn).first()
                if existing:
                    existing.username = email
                    existing.full_name = name
                    existing.class_section = section
                    print(f"Updated {name} to {email}")
                else:
                    user = models.User(
                        username=email,
                        full_name=name,
                        role="student",
                        urn=urn,
                        class_section=section,
                        semester="Semester 1",
                        department="Computer Science Engineering (CSE)"
                    )
                    user.set_password("password123")
                    db.add(user)
                    print(f"Added {name} ({urn}) in section {section} with email {email}")
                    
        db.commit()
        print("All students successfully updated/added to DB!")
    except Exception as e:
        db.rollback()
        print(f"Error seeding students: {e}")
    finally:
        db.close()

if __name__ == "__main__":
    seed_students()
